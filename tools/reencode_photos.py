#!/usr/bin/env python3
"""
One-off: shrink existing SwapPH photos so they stop eating the free egress.

For every photo on a listing that is still active it
  1. builds a 400px WebP thumbnail  -> written to thumb_url (used by the feed)
  2. re-encodes the full image as 1000px WebP -> replaces url (used by the carousel)

Old files are left in storage, so nothing is lost if you want to roll back.
Already-processed photos are skipped, so the script is safe to re-run.

With --all it covers closed listings too. Their photos never reach the feed,
but the owner still sees them in the archive on their profile, so they are
re-encoded rather than dropped.

Usage:
    SUPABASE_SERVICE_KEY='paste-service-role-key' python3 tools/reencode_photos.py
    SUPABASE_SERVICE_KEY='...' python3 tools/reencode_photos.py --dry-run
    SUPABASE_SERVICE_KEY='...' python3 tools/reencode_photos.py --all
    SUPABASE_SERVICE_KEY='...' python3 tools/reencode_photos.py --cleanup
"""

import io
import json
import os
import sys
import urllib.request
import urllib.error

from PIL import Image

PROJECT = "aoasoksilellqvkfwcal"
BASE = f"https://{PROJECT}.supabase.co"
BUCKET = "listing-photos"
MARKER = f"/{BUCKET}/"

THUMB_WIDTH, THUMB_QUALITY = 400, 75
FULL_WIDTH, FULL_QUALITY = 1000, 80

KEY = os.environ.get("SUPABASE_SERVICE_KEY", "").strip()
DRY_RUN = "--dry-run" in sys.argv
CLEANUP = "--cleanup" in sys.argv
ALL = "--all" in sys.argv  # include closed listings (owner sees them in Archive)

if not KEY:
    sys.exit(
        "Set SUPABASE_SERVICE_KEY first.\n"
        "Supabase dashboard -> Project Settings -> API -> service_role key.\n\n"
        "  SUPABASE_SERVICE_KEY='...' python3 tools/reencode_photos.py"
    )


def request(url, method="GET", body=None, headers=None, raw=False):
    hdrs = {"apikey": KEY, "Authorization": f"Bearer {KEY}"}
    hdrs.update(headers or {})
    data = body
    if body is not None and not isinstance(body, (bytes, bytearray)):
        data = json.dumps(body).encode()
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    with urllib.request.urlopen(req) as res:
        payload = res.read()
    return payload if raw else (json.loads(payload) if payload else None)


def fetch(url):
    with urllib.request.urlopen(url) as res:
        return res.read()


def encode(data, width, quality):
    img = Image.open(io.BytesIO(data))
    img = img.convert("RGB")
    if img.width > width:
        height = round(img.height * width / img.width)
        img = img.resize((width, height), Image.LANCZOS)
    out = io.BytesIO()
    img.save(out, "WEBP", quality=quality, method=6)
    return out.getvalue()


def upload(path, blob):
    url = f"{BASE}/storage/v1/object/{BUCKET}/{path}"
    headers = {"Content-Type": "image/webp", "x-upsert": "true"}
    request(url, method="POST", body=bytes(blob), headers=headers, raw=True)
    return f"{BASE}/storage/v1/object/public/{BUCKET}/{path}"


BACKUP = os.path.join(os.path.dirname(__file__), "photo_urls_backup.json")


def cleanup():
    """Delete the pre-conversion originals.

    Only removes a file when the row now points somewhere else, i.e. the
    replacement really happened. Photos that were never converted are left
    alone, so running this before a conversion pass costs nothing.
    """
    if not os.path.exists(BACKUP):
        sys.exit(f"No backup at {BACKUP} — nothing to clean up.")

    with open(BACKUP) as f:
        old = json.load(f)

    current = {
        r["id"]: r["url"]
        for r in request(f"{BASE}/rest/v1/listing_photos?select=id,url")
    }

    stale, kept = [], 0
    for row in old:
        now = current.get(row["id"])
        if now and now != row["url"] and MARKER in row["url"]:
            stale.append(row["url"].split(MARKER, 1)[1])
        else:
            kept += 1

    print(f"{len(stale)} originals replaced and safe to delete, {kept} left alone")
    if DRY_RUN or not stale:
        return

    for i in range(0, len(stale), 50):
        batch = stale[i : i + 50]
        request(
            f"{BASE}/storage/v1/object/{BUCKET}",
            method="DELETE",
            body={"prefixes": batch},
        )
        print(f"deleted {i + len(batch)}/{len(stale)}")

    print("done")


def main():
    if CLEANUP:
        cleanup()
        return

    query = f"{BASE}/rest/v1/listing_photos?select=id,url,thumb_url,listings!inner(is_active)"
    if not ALL:
        query += "&listings.is_active=eq.true"
    rows = request(query)
    print(f"{len(rows)} photos on {'all' if ALL else 'active'} listings")
    if DRY_RUN:
        print("dry run, nothing will be written")

    # Keep the original links so a bad run can be undone. Rows from an earlier
    # pass stay untouched, new ones are appended — --cleanup reads this file to
    # decide which originals are safe to delete.
    if not DRY_RUN:
        saved_rows = []
        if os.path.exists(BACKUP):
            with open(BACKUP) as f:
                saved_rows = json.load(f)
        known = {r["id"] for r in saved_rows}
        fresh = [
            {"id": r["id"], "url": r["url"], "thumb_url": r.get("thumb_url")}
            for r in rows
            if r["id"] not in known
        ]
        if fresh:
            with open(BACKUP, "w") as f:
                json.dump(saved_rows + fresh, f, indent=2)
            print(f"{len(fresh)} more original links saved to {BACKUP}")

    saved = done = skipped = failed = 0

    for i, row in enumerate(rows, 1):
        url = row["url"]
        if MARKER not in url:
            skipped += 1
            continue
        if row.get("thumb_url"):
            skipped += 1
            continue

        path = url.split(MARKER, 1)[1]
        stem = path.rsplit(".", 1)[0]
        label = path.split("/")[-1]

        try:
            original = fetch(url)
            thumb = encode(original, THUMB_WIDTH, THUMB_QUALITY)
            full = encode(original, FULL_WIDTH, FULL_QUALITY)

            before = len(original)
            after = len(thumb) + len(full)
            saved += before - after

            print(
                f"[{i}/{len(rows)}] {label}  "
                f"{before // 1024}K -> full {len(full) // 1024}K + thumb {len(thumb) // 1024}K"
            )

            if DRY_RUN:
                done += 1
                continue

            thumb_url = upload(f"{stem}_thumb.webp", thumb)
            full_url = upload(f"{stem}_full.webp", full)

            request(
                f"{BASE}/rest/v1/listing_photos?id=eq.{row['id']}",
                method="PATCH",
                body={"url": full_url, "thumb_url": thumb_url},
                headers={"Prefer": "return=minimal"},
            )
            done += 1
        except Exception as e:  # keep going, one bad photo must not stop the run
            failed += 1
            print(f"[{i}/{len(rows)}] {label}  FAILED: {e}")

    print(
        f"\ndone {done} · skipped {skipped} · failed {failed} · "
        f"saved about {saved // 1024 // 1024} MB per full pass over the feed"
    )


if __name__ == "__main__":
    main()
