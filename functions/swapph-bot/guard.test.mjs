// node --test functions/swapph-bot/guard.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spamReason, AUTO} from './spam-rules.mjs';
import {guard, spamButton} from './guard.mjs';

const SPAM = [
  'ПРИГЛАШАЮ на не сложную деятельность 2-3 человека.\nОт 1150 долларов  в неделю стабильно и безопасно!!!!\nЗа подробностями пишите «+» @someone',
  'ПРИГЛАШАЮ на удалённую деятельность 2-3 человека.\nОт 1150 долларов  в неделю стабильно и безопасно!!!!\nЗа подробностями пишите «+» @someone',
];
const NORMAL = [
  'Продаю скейтборд Penny 22 дюйма, практически новый, отдам за 3000 бат.',
  'Приглашаю на женский круг в пятницу, пишите в личку',
  'Сдаю байк от 3000 бат в неделю',
  'Отдам детские вещи даром, пишите + в комментариях',
  'Ищу работу, доход от 500 долларов в месяц устроит',
  'Приглашаю на йогу, оздоровительная деятельность для всех',
];

const chat = {id: -100, type: 'supergroup', username: 'baraholka_phangan'};
const msg = (text, id = 1) => ({chat, message_id: id, from: {id: 7, first_name: 'L'}, text});

function fakes() {
  const rows = [], calls = [];
  const reply = (data, status = 200) => ({ok: status < 300, status, json: async () => data});
  const db = async (path, init = {}) => {
    const q = new URLSearchParams(path.split('?')[1]);
    const match = r => ['id', 'author_id'].every(k => !q.get(k) || String(r[k]) === q.get(k).slice(3)) &&
      (!q.get('allowed') || r.allowed);
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      if (rows.some(r => r.message_id === body.message_id)) return reply({}, 409);
      const row = {id: rows.length + 1, deleted: false, allowed: false, ...body};
      rows.push(row);
      return reply([row]);
    }
    if (init.method === 'PATCH') {
      rows.filter(match).forEach(r => Object.assign(r, JSON.parse(init.body)));
      return reply(null);
    }
    return reply(rows.filter(match));
  };
  const tg = async (method, body) => {
    calls.push([method, body]);
    return reply({ok: true, result: {status: 'member'}});
  };
  return {rows, calls, deps: {db, tg, adminId: '1'}, did: m => calls.filter(c => c[0] === m).length};
}

test('два сообщения из барахолки ловятся', () => {
  for (const t of SPAM) assert.equal(spamReason(msg(t)), 'набор в команду за доход', t);
});

test('обычные объявления не трогаются', () => {
  for (const t of NORMAL) assert.equal(spamReason(msg(t)), undefined, t);
});

test('наблюдение: только письмо админу', async () => {
  const f = fakes();
  assert.equal(await guard(msg(SPAM[0]), {...f.deps, observe: true}), true);
  assert.equal(f.did('deleteMessage'), 0);
  assert.equal(f.did('banChatMember'), 0);
  assert.equal(f.did('sendMessage'), 1);
  await guard(msg(SPAM[0]), {...f.deps, observe: true});
  assert.equal(f.did('sendMessage'), 1, 'повтор не присылается');
});

test('боевой режим удаляет, блокирует только кнопка', async () => {
  const f = fakes();
  await guard(msg(SPAM[0]), {...f.deps, observe: false});
  assert.equal(f.did('deleteMessage'), 1);
  assert.equal(f.did('banChatMember'), 0);
  await spamButton({id: 'x', data: 'as:ban:1', from: {id: 1}}, f.deps);
  assert.equal(f.did('banChatMember'), 1);
});

test('«Это не спам» возвращает текст и отпускает автора', async () => {
  const f = fakes();
  await guard(msg(SPAM[0]), {...f.deps, observe: false});
  await spamButton({id: 'x', data: 'as:ok:1', from: {id: 1}}, f.deps);
  assert.ok(f.calls.some(([m, b]) => m === 'sendMessage' && b.chat_id === -100));
  assert.equal(await guard(msg(SPAM[1], 2), {...f.deps, observe: false}), false);
});

test('админов чата и карточки SwapPH не проверяем', async () => {
  const f = fakes();
  const adminTg = async () => ({json: async () => ({ok: true, result: {status: 'administrator'}})});
  assert.equal(await guard(msg(SPAM[0]), {...f.deps, tg: adminTg}), false);
  assert.equal(await guard({...msg(SPAM[0]), via_bot: {username: 'alexakpg_BOT'}}, f.deps), false);
});

test('образцы 14.12: «начальник», u.s.d.t. с точками и SIP ловятся', () => {
  for (const t of [
    'выходи на связь, сведу с Михаилом, начальником',
    'Покупаю u.s.d.t. при личной встерче. Предлагаю отличный курс.',
    'BILLI TELL\nGSM / SIP без головняка\nНаправления: РФ, Мобильные\n2-3 этап SIP GSM 80$ МТС/БИЛАЙН/МЕГАФОН\nЛичного менеджера, Бота для пополнений, Мультисип, Тестовый доступ\n#РазрешеноАдминистрацией #ВнесёнДепозит\nПодключение и вопросы в ЛС @billi_tel #sip #gsm'
  ]) assert.ok(AUTO.has(spamReason(msg(t))), t);
});

test('уборка, вопросы про симку и связь остаются', () => {
  for (const t of [
    'По уборке могу рекомендовать берманочку, 200 бат в час, +66 00 000 0000',
    'Какая симка лучше на Пангане, МТС или Мегафон тут ловят?',
    'Мой МТС и Билайн не принимают смс, кто знает как настроить GSM?',
    'Выходи на связь, мы тебя потеряли!'
  ]) assert.equal(spamReason(msg(t)), undefined, t);
});

test('«вакансия» на крипте ловится, обычные вакансии нет', () => {
  assert.ok(AUTO.has(spamReason(msg('Вакансия: Специалист по автоматизации торговых процессов (AI Operations Engineer)\nКомпания: команда на рынке цифровых активов\nФормат: полностью удалённо\nУровень: без опыта (обучаем с нуля)\nДоход: 150 000 – 450 000 ₽\nИлья Telegram @someone'))));
  for (const t of [
    'Вакансия: бариста в кафе в Шритану, без опыта, обучаем с нуля, доход 20 000 бат',
    'Ищем учителя английского, формат полностью удалённо, доход от 500$',
  ]) assert.equal(spamReason(msg(t)), undefined, t);
});

const AUTO_SAMPLES = [
  'Достойные выплаты за проделанную работу\nКаждую субботу расчет\n0т 500$ в неделю\nОплачиваем переезд\nПредоставляем жилье для нуждающихся\nСвязь с оператором: @operator',
  'Первым 5 человек кто кинет + в ЛС\nСкину по 700 рублей',
  'У кого ещё проблема с деньгами?\nПишите, помогу',
  'Ищу амбициозных парней в академию межбирж. От вас процент с прибыли. 18+',
  '[ДАМ ВОРК] ИЩУ ЛЮДЕЙ В КОМАНДУ, обучение с нуля, опыт не требуется, заработок от 500$ в неделю, только РФ',
  'Назначил(а) вас администратором! Открыт набор в BYBIT | BINANCE, без опыта, до 160$ в день, ежедневные выплаты, отправьте «+» в личные',
  'Продвижение в Telegram с размещением рекламы, база 1000+ проверенных чатов, рассылками и инвайтом, таргетированной рекламой',
  'ммяяяуу Лиирика гарррсон шыышкки и мн другое',
  'ДОХОД $1000–2000 В НЕДЕЛЮ | УКРАИНА + ЕС\nнабираем людей в команду, без опыта, выплаты в USDT/BTC, тестовое задание, $30, @someone',
  'ХОЧЕШ ПРАЦЮВАТИ ВІДДАЛЕНО ТА ЗАРОБЛЯТИ ВІД 65 000 ГРН?\nдосвід не обов\'язковий, пиши в Telegram',
  'Это не бумажка, это настоящее М.В.У. Голограмма, печати, микротиснение. Канал в профиле',
  'Предоставляем хорошо оплачиваемую занятость 150$ смена, LS @someone',
  'Нужны девушки и мужчины, поставка цветов, оплата на руки, за подробностями в личные',
  'ДЕКАБРЬ — ВРЕМЯ НОВЫХ НАЧИНАНИЙ!\nДополнительный источник дохода. Напиши мне в личные сообщения — расскажу всё лично',
  'если кому то грустно или нет настроения, пишите в телегу kaifmag. там 🌿❄️🍫❄️🥥',
  'Нужны рабочие, разгрузить фургон, оплата на руки 4000 на человека, за подрообностями в личные',
];
const REVIEW_SAMPLES = [
  'Нужен курьер налички',
  'Нужны рабочие, оплата на руки 3000',
  'Даём в долг сейчас всем',
];

test('образцы 15.12: удаляемые виды ловятся', () => {
  for (const t of AUTO_SAMPLES) assert.ok(AUTO.has(spamReason(msg(t))), t);
});

test('образцы 15.12: короткие только на проверку', () => {
  for (const t of REVIEW_SAMPLES) {
    const r = spamReason(msg(t));
    assert.ok(r && !AUTO.has(r), t + ' -> ' + r);
  }
});

test('обычные объявления с долгом, курьером и цветами не задеты', () => {
  for (const t of [
    'Нужен курьер на байке развозить заказы по острову, пишите в личку',
    'Отдам в долг зарядку, верну завтра',
    'Продам цветы в горшках, поставка из Бангкока раз в неделю',
    'Ищу удалённую работу без опыта, готова учиться',
    'Печати и штампы на заказ, есть голограмма на упаковку',
  ]) assert.equal(spamReason(msg(t)), undefined, t);
});

test('обычные объявления про рабочих, настроение и начинания не задеты', () => {
  for (const t of [
    'Нужны рабочие на стройку дома, оплата договорная, пишите в личку',
    'Если грустно, приходите на какао-церемонию в пятницу',
    'Новое начинание: открываем мастерскую керамики, приходите знакомиться',
    'Разгрузить вещи после переезда поможем за пиво, пишите',
  ]) assert.equal(spamReason(msg(t)), undefined, t);
});

test('объявление мастера и вопрос про перевод денег не трогаем (16.12)', () => {
  for (const t of [
    'Привет, меня зовут Валерий. Предлагаю услуги по ремонту, электрика, сантехника тоже. Преподаю вождение, байк/авто. Преподаю плавание с нуля, дети/взрослые',
    'Кто может помочь перевести деньги из России? Пишите'
  ]) assert.equal(spamReason(msg(t)), undefined, t);
});

test('подменённые буквы и «свежие тайники» удаляются (17.12)', () => {
  for (const text of [
    'Пσмσжем λегальнσ изгσтσвить В/У λюбых қатегσрий с σфициальным внσсσм в базу',
    'Быстро,қачественно σтқрыβаем πрāвā дλя всех кāтегорий\nПσмσжем βосстанσвить πрāвā утерянные или уқрāдеnные\nПσлнāя проβоΔкā πσ бāзе ГИБДД',
    'Т0лько свежuе тайнuku!'
  ]) assert.ok(AUTO.has(spamReason({text})), text);
});

test('латиница и значки в обычных объявлениях не считаются маскировкой (17.12)', () => {
  for (const text of [
    'Кто знает, где купить α-липоевую кислоту и β-каротин?',
    'Продаю iPhone, Wi-Fi роутер и PlayStation, пишите',
    'Свежие тайские фрукты с доставкой'
  ]) assert.equal(spamReason({text}), undefined, text);
});
