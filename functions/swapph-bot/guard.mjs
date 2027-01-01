// Антиспам барахолки: что делать с найденным сообщением и с кнопками админа.
// db и tg передаются снаружи, поэтому всё проверяется тестом без Telegram и базы.
import {spamReason, fragmentKind, AUTO} from './spam-rules.mjs';

// true: бот только присылает находки админу и сам ничего не удаляет.
// false (с 15.12.2026): причины из AUTO бот удаляет сам, остальные только присылает на проверку.
export const OBSERVE_ONLY = false;

export const CHAT = 'baraholka_phangan';
const SELF_BOT = 'alexakpg_bot';

const ok = async res => (await res.json().catch(() => null))?.ok === true;

const nameOf = m => m.sender_chat?.title ||
  [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') + (m.from?.username ? ' @' + m.from.username : '') ||
  'неизвестен';

const buttons = (rows) => ({inline_keyboard: rows.map(([text, data]) => [{text, callback_data: data}])});

const report = (tg, chatId, text, rows) => tg('sendMessage', {
  chat_id: chatId, text, link_preview_options: {is_disabled: true},
  ...(rows ? {reply_markup: buttons(rows)} : {}),
});

async function isChatAdmin(tg, chatId, userId) {
  const res = await tg('getChatMember', {chat_id: chatId, user_id: userId});
  const data = await res.json().catch(() => null);
  return ['creator', 'administrator'].includes(data?.result?.status);
}

// Возвращает true, если сообщение признано спамом (тогда отвечать на него не нужно).
export async function guard(message, {db, tg, adminId, observe = OBSERVE_ONLY}) {
  if (!adminId) return false;
  // Посты связанного канала, анонимного админа и карточки самого SwapPH не проверяем.
  if (message.is_automatic_forward || message.sender_chat?.id === message.chat.id) return false;
  if (message.via_bot?.username?.toLowerCase() === SELF_BOT) return false;
  if (String(message.from?.id) === String(adminId)) return false;
  const reason = spamReason(message);
  const kind = reason ? undefined : fragmentKind(message);
  if (!reason && kind === undefined) return false;

  const author = message.sender_chat?.id ?? message.from?.id;
  const allowed = await db(`spam_log?author_id=eq.${author}&allowed=is.true&select=id&limit=1`);
  if (!allowed.ok) throw new Error('spam_log read failed');
  if ((await allowed.json()).length) return false;
  if (!message.sender_chat && await isChatAdmin(tg, message.chat.id, author)) return false;

  const text = message.text || message.caption || '';
  const created = await db('spam_log', {
    method: 'POST',
    headers: {Prefer: 'return=representation'},
    body: JSON.stringify({
      chat_id: message.chat.id, message_id: message.message_id, author_id: author,
      is_channel: !!message.sender_chat, name: nameOf(message), body: text, reason: reason || FRAGMENT + kind,
      thread_id: message.is_topic_message ? message.message_thread_id : null,
    }),
  });
  // Это сообщение уже разбирали (повтор от Telegram или правка).
  if (created.status === 409 && !reason) return false;
  if (!created.ok && created.status !== 409) throw new Error('spam_log write failed');
  // Но одно слово могли потом отредактировать в рекламу: такую запись разбираем заново.
  const [row] = created.status === 409
    ? await rewrite(db, message, {body: text, reason})
    : await created.json();
  if (!row) return true;
  if (!reason) return fragments(message, author, {db, tg, adminId, observe});

  const quote = message.quote?.text ? '\nЦитата: ' + message.quote.text : '';
  const body = bodyOf(row, (text + quote).slice(0, 1500), message.chat.username);
  await act(row, reason, body, {db, tg, adminId, observe: observe || !AUTO.has(reason)});
  return true;
}

const bodyOf = (row, text, chat) => 'Автор: ' + row.name + '\n\n' + text + '\n\nhttps://t.me/' + chat + '/' + row.message_id;

// Слова по одному: строки с ними лежат в spam_log. Два разных слова от одного автора за 10 минут: убираем все.
const FRAGMENT = 'кусок:';
const WINDOW = 10 * 60 * 1000;

async function fragments(message, author, {db, tg, adminId, observe}) {
  const since = new Date(Date.now() - WINDOW).toISOString();
  const res = await db(`spam_log?chat_id=eq.${message.chat.id}&author_id=eq.${author}` +
    `&reason=like.${encodeURIComponent(FRAGMENT)}*&created_at=gte.${since}&select=*`);
  if (!res.ok) throw new Error('spam_log read failed');
  const recent = await res.json();
  if (new Set(recent.map(r => r.reason)).size < 2) return false;
  for (const row of recent.filter(r => !r.deleted))
    await act(row, 'реклама наркотиков', bodyOf(row, row.body, message.chat.username), {db, tg, adminId, observe});
  return true;
}

// Меняет причину и текст у записи, где лежало только одно слово. Другие записи не трогает.
async function rewrite(db, message, patch) {
  const res = await db(`spam_log?chat_id=eq.${message.chat.id}&message_id=eq.${message.message_id}` +
    `&reason=like.${encodeURIComponent(FRAGMENT)}*&deleted=is.false`,
    {method: 'PATCH', headers: {Prefer: 'return=representation'}, body: JSON.stringify(patch)});
  if (!res.ok) throw new Error('spam_log write failed');
  return res.json();
}

// Удаляет сообщение из строки журнала (или только спрашивает) и пишет админу.
async function act(row, reason, body, {db, tg, adminId, observe}) {
  if (observe) {
    await report(tg, adminId, 'Похоже на спам: ' + reason + '\n' + body + '\n\nЯ пока ничего не удаляла.',
      [['Удалить и заблокировать', 'as:kill:' + row.id], ['Это не спам', 'as:ok:' + row.id]]);
    return;
  }

  if (await ok(await tg('deleteMessage', {chat_id: row.chat_id, message_id: row.message_id}))) {
    await mark(db, row.id, {deleted: true});
    await report(tg, adminId, 'Удалила спам: ' + reason + '\n' + body,
      [['Заблокировать', 'as:ban:' + row.id], ['Это не спам', 'as:ok:' + row.id]]);
  } else {
    await report(tg, adminId, 'Не удалила (сообщения уже нет или у бота нет права удалять): ' + reason + '\n' + body,
      [['Удалить и заблокировать', 'as:kill:' + row.id], ['Это не спам', 'as:ok:' + row.id]]);
  }
}

const mark = (db, id, patch) => db(`spam_log?id=eq.${id}`, {
  method: 'PATCH', headers: {Prefer: 'return=minimal'}, body: JSON.stringify(patch),
});

// Кнопки «as:действие:номер». Права админа проверяет вызывающий код.
export async function spamButton(cb, {db, tg}) {
  const [, action, id] = /^as:(kill|ban|unban|ok):(\d+)$/.exec(cb.data || '') || [];
  const answer = text => tg('answerCallbackQuery', {callback_query_id: cb.id, ...(text ? {text} : {})});
  if (!action) return answer();
  const res = await db(`spam_log?id=eq.${id}&select=*`);
  const row = res.ok ? (await res.json())[0] : null;
  if (!row) return answer('Записи не нашла');
  await answer();

  const admin = cb.from.id;
  const target = row.is_channel ? {chat_id: row.chat_id, sender_chat_id: row.author_id}
    : {chat_id: row.chat_id, user_id: row.author_id};
  const fail = text => report(tg, admin, text + ' Проверьте права бота в барахолке.');
  const unban = () => tg(row.is_channel ? 'unbanChatSenderChat' : 'unbanChatMember',
    row.is_channel ? target : {...target, only_if_banned: true});

  if (action === 'kill' || action === 'ban') {
    if (action === 'kill') {
      if (await ok(await tg('deleteMessage', {chat_id: row.chat_id, message_id: row.message_id}))) {
        await mark(db, row.id, {deleted: true});
      } else {
        await fail('Сообщение удалить не смогла (возможно, его уже нет).');
      }
    }
    const banned = await ok(await tg(row.is_channel ? 'banChatSenderChat' : 'banChatMember', target));
    return banned
      ? report(tg, admin, 'Заблокировала: ' + row.name, [['Разблокировать', 'as:unban:' + row.id]])
      : fail('Не смогла заблокировать: ' + row.name + '.');
  }

  if (action === 'unban') {
    return await ok(await unban())
      ? report(tg, admin, 'Разблокировала: ' + row.name)
      : fail('Не смогла разблокировать.');
  }

  // «Это не спам»: автора больше не трогаем, удалённый текст возвращаем в чат.
  await mark(db, row.id, {allowed: true});
  await unban();
  if (!row.deleted) return report(tg, admin, 'Запомнила: ' + row.name + ' больше не проверяю.');
  const sent = await ok(await tg('sendMessage', {
    chat_id: row.chat_id, ...(row.thread_id ? {message_thread_id: row.thread_id} : {}),
    text: 'Это сообщение удалено по ошибке, возвращаем.\nАвтор: ' + row.name + '\n\n' + row.body,
  }));
  if (!sent) return fail('Не смогла вернуть сообщение.');
  await mark(db, row.id, {deleted: false});
  return report(tg, admin, 'Вернула сообщение в чат. ' + row.name + ' больше не проверяю.');
}
