#!/bin/bash
# Double-click helper for reencode_photos.py.
# The key is typed into the prompt below and never stored anywhere.

cd "$(dirname "$0")/.." || exit 1
clear

echo
echo "  УБОРКА ФОТО SwapPH"
echo "  ─────────────────────────────────────────────"
echo
echo "  Нужен service_role ключ из Supabase:"
echo "  Project Settings → API → service_role → Copy"
echo
echo "  Щёлкни по этому окну, нажми Cmd+V и Enter."
echo "  Ключ будет виден на экране, так проще проверить,"
echo "  что вставилось именно то. Начинается он с eyJ."
echo

read -r -p "  Ключ: " SUPABASE_SERVICE_KEY
export SUPABASE_SERVICE_KEY
echo

fail() {
  echo "  $1"
  echo
  echo "  Скопируй ключ заново и запусти файл ещё раз."
  echo "  Supabase → Project Settings → API Keys →"
  echo "  вкладка Legacy API keys → строка service_role → Copy"
  echo
  read -r -n 1 -p "  Нажми любую клавишу..."
  exit 1
}

if [ -z "$SUPABASE_SERVICE_KEY" ]; then
  fail "Ничего не вставилось, поле пустое."
fi

# A real key is one long ASCII string that starts with eyJ.
if ! printf '%s' "$SUPABASE_SERVICE_KEY" | LC_ALL=C grep -qE '^eyJ[A-Za-z0-9_.-]+$'; then
  fail "Это не ключ, а какой-то другой текст."
fi

ROLE=$(python3 - <<'PY'
import base64, json, os
part = os.environ["SUPABASE_SERVICE_KEY"].split(".")[1]
part += "=" * (-len(part) % 4)
print(json.loads(base64.urlsafe_b64decode(part)).get("role", ""))
PY
) || fail "Ключ выглядит поломанным."

if [ "$ROLE" != "service_role" ]; then
  fail "Это ключ роли «$ROLE», а нужен service_role."
fi

echo "  Ключ принят."
echo

echo "  ─────────────────────────────────────────────"
echo "  ШАГ 1. Смотрим, ничего не меняем."
echo "  ─────────────────────────────────────────────"
echo

python3 tools/reencode_photos.py --all --dry-run || {
  echo
  echo "  Что-то пошло не так. Скопируй текст выше и покажи мне."
  echo
  read -r -n 1 -p "  Нажми любую клавишу..."
  exit 1
}

echo
echo "  ─────────────────────────────────────────────"
echo "  ШАГ 2. Пережать по-настоящему?"
echo
echo "  Фото станут легче, ссылки в базе поменяются."
echo "  Старые файлы пока останутся на месте,"
echo "  так что откатиться будет можно."
echo "  ─────────────────────────────────────────────"
echo

read -r -p "  Пережимаем? Напиши да и нажми Enter: " ANSWER
echo

case "$ANSWER" in
  да|Да|ДА|yes|y|Y)
    python3 tools/reencode_photos.py --all
    echo
    echo "  Готово. Возвращайся в чат, я проверю по базе."
    ;;
  *)
    echo "  Остановились. Ничего не изменилось."
    ;;
esac

echo
read -r -n 1 -p "  Нажми любую клавишу, чтобы закрыть..."
echo
