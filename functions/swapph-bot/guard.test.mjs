// node --test functions/swapph-bot/guard.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spamReason, fragmentKind, AUTO} from './spam-rules.mjs';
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
    const like = q.get('reason')?.slice(5, -1);
    const match = r => (!q.get('message_id') || r.message_id === Number(q.get('message_id').slice(3))) &&
      (!q.get('deleted') || !r.deleted) && (!like || r.reason.startsWith(decodeURIComponent(like))) && ['id', 'author_id'].every(k => !q.get(k) || String(r[k]) === q.get(k).slice(3)) &&
      (!q.get('allowed') || r.allowed);
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      if (rows.some(r => r.message_id === body.message_id)) return reply({}, 409);
      const row = {id: rows.length + 1, deleted: false, allowed: false, ...body};
      rows.push(row);
      return reply([row]);
    }
    if (init.method === 'PATCH') {
      const found = rows.filter(match);
      found.forEach(r => Object.assign(r, JSON.parse(init.body)));
      return reply(found);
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

test('образцы 21.12: команда с криптой, МВУ, «хрустящие», оплата за действия, юсдт, фишинг', () => {
  for (const text of [
    '✅ИЩУ Людей в команду на Обучение✅\nпрофит в неделю 400-900$\nОт вас Нужно:\nУмение пользоваться криптовалютой\nТелефон или ПК\nстартовый капитал 10$\nСвязь: @someone',
    'Ищу человека для долгосрочного партнёрства в сфере crypto\nОпыт не обязателен — помогу разобраться\nДоход от 250$ в день\nМоё вознаграждение — процент',
    '🏍 Меньше остановок — больше дороги. М.В.У. для байкеров, 100% прохождений. Кан ал в профиле',
    '💵 $65 за рас печатку — одни расходы. М.В.У. — спокойствие. Кан ал в профиле',
    'Привет, есть предложение поднять пару хрустящих за пару часов.\nКидай «Я» в ЛС',
    'Заплачу за пару простых действий от 10тыс_руб ! детали в лс !',
    'Подскажите, кто может помочь с юсдт',
    'Чат (ПАНГАН Жители | 2016 | Таиланд чат) переносится\n\nНажмите кнопку ниже, чтобы перейти в новый'
  ]) assert.ok(AUTO.has(spamReason({text})), text);
});

test('обычные сообщения про крипту, права, переезд и обмен не удаляются (21.12)', () => {
  for (const text of [
    'Подскажите, где на Пангане принимают криптовалюту?',
    'Кто может помочь с переездом? Заплачу за помощь',
    'У кого есть канал про М.В.У. и как получить права в Тайланде?',
    'Наш чат по йоге переезжает в субботу в новый зал, приходите'
  ]) assert.equal(spamReason({text}), undefined, text);
  for (const text of ['Куплю юсдт, напишите', 'Продам usdt за баты'])
    assert.ok(!AUTO.has(spamReason({text})), text);
});

test('образцы 23.12: крипто-команда и ссылка из иероглифов удаляются, ролик только на проверку', () => {
  for (const x of [
    'Ищу ещё одного-двух человек в команду для онлайн деятельности\nНаправление - цифровые активы\nДоход от 2000$ в неделю\nнужен криптокошелёк и 10-50$',
    'ДАМ РАБОТУ ОНЛАЙН ‼️\nДоход: $400-900 / неделю\nпонимание сферы криптовалют\nСВЯЗЬ :@Orlovsky_Kirilll',
    '佛.cc',
  ]) assert.ok(AUTO.has(spamReason(msg(x))), x);
  const video = {...msg(''), text: undefined, caption: 'для настроения', video: {}};
  assert.equal(spamReason(video), 'видео «для настроения»');
  assert.ok(!AUTO.has(spamReason(video)));
  assert.equal(spamReason(msg('Включила музыку для настроения')), undefined);
  assert.equal(spamReason(msg('Ищу в команду по уборке, доход 30000 бат')), undefined);
});

test('образцы 26.12: вербовка на китайском, уборщики за рубли, «подкину кешика» удаляются', () => {
  for (const x of [
    '色料直盘招人做事',
    'Срочно требуются уборщики/уборщицы\n4-5к руб/смена\nВсе расходы на проезд покрываем\n\nУзнать информацию - @panianna638',
    'В холодильнике крыса повесилась? подкину кешика за банальные действия',
  ]) assert.ok(AUTO.has(spamReason(msg(x))), x);
  for (const x of [
    'Требуются уборщицы на виллу в Шритану, 500 бат за смену, проезд оплачиваем',
    'Подкину деньги за такси, кто едет в Тонгсалу?',
    'У нас в холодильнике крыса повесилась, где вкусно поесть?',
  ]) assert.equal(spamReason(msg(x)), undefined, x);
});

test('образцы 28.12: наркотики, растянутые буквы, реклама на китайском', () => {
  for (const x of [
    'Мефчик, Гаш\nработёнка не пыльная\nплата в шопе до 180$ смена\nдетали @Igoreg_shop',
    'ммя яяуу лии ррика гаа рррсон к0 о кс  и мн друугг ое',
    'Синтетика-Натур-Аптека-Психоделики🎊\nОсталось не так много успейте попробовать\nУзнай что попадется тебе у нас в ЛС!',
    '🚨接T.G.广.告.代.发，帮你多曝光、多获客、多成交！@JLDF99',
  ]) assert.ok(AUTO.has(spamReason(msg(x))), x);
  const promo = spamReason(msg('Ищем промоутера!\nРабота несложная, график обсуждаем, оплата достойная.\nВсе подробности — в лс'));
  assert.ok(promo && !AUTO.has(promo));
  for (const x of [
    'Где тут аптека с натуральной косметикой?',
    'Люблю лирику, кто идёт на вечер стихов?',
    '请问哪里可以租摩托车？',
    'Ищем промоутера на вечеринку в субботу, 800 бат, пишите сюда',
  ]) assert.equal(spamReason(msg(x)), undefined, x);
});

test('скрины 30.12: простые действия, наркотики врозь и в имени, рабочие за рубли, ссылка 18+', () => {
  for (const t of [
    'Сидишь без денег ? К Нг плачу от 5к руб за несколько простых действий',
    'М З Ф, К 0 К А, ЛСD, ГРИБЫ - есть дставка по таю!',
    'М 3 Ф, К 0 К А - есть доставка',
    'Требуються срочно рабочие на стройку\n5к руб/смена\nРасходы на проезд покрываем',
    'Срочно требуются водители\n5к руб/смена\nВсе расходы покрываем\n\nУзнать информацию о вакансии - @panogle',
    'https://nethouse.id/bdsm'
  ]) assert.ok(AUTO.has(spamReason(msg(t))), t);
  assert.ok(AUTO.has(spamReason({...msg('Искали?'), from: {id: 7, first_name: 'к0кс fен меf герыч кисл0та м0лли в профиле'}})));
});

test('доставка еды, имя Молли и вакансия в батах остаются', () => {
  for (const t of [
    'Доставка: пицца с грибами и кока-кола',
    'Требуются водители, 700 бат за смену, расходы покрываем',
    'https://example.com/essex-house'
  ]) assert.equal(spamReason(msg(t)), undefined, t);
  assert.equal(spamReason({...msg('Всем привет'), from: {id: 7, first_name: 'Молли'}}), undefined);
});

const say = (id, text, from = 7) => ({...msg(text, id), from: {id: from, first_name: 'L'}});

test('слова по одному: два разных от одного автора удаляются все', async () => {
  const f = fakes();
  assert.equal(await guard(say(1, 'ммяяяу'), f.deps), false);
  assert.equal(f.did('deleteMessage') + f.did('sendMessage'), 0);
  assert.equal(await guard(say(2, 'ларрриса'), f.deps), true);
  assert.equal(f.did('deleteMessage'), 2);
  for (const [id, t] of [[3, 'Шы ииххи'], [4, 'га ррик'], [5, 'и к0 оо кс']]) assert.equal(await guard(say(id, t), f.deps), true, t);
  assert.deepEqual(f.calls.filter(c => c[0] === 'deleteMessage').map(c => c[1].message_id), [1, 2, 3, 4, 5]);
});

test('одно мяу, повтор мяу и слова разных людей остаются', async () => {
  const f = fakes();
  assert.equal(await guard(say(1, 'мяяяу'), f.deps), false);
  assert.equal(await guard(say(1, 'мяяяу'), f.deps), false);
  assert.equal(await guard(say(2, 'мяяяу'), f.deps), false);
  assert.equal(await guard(say(3, 'ларрриса', 8), f.deps), false);
  for (const t of ['Лариса', 'лирика', 'кокос', 'мяу', 'Гарик']) assert.equal(fragmentKind(say(9, t)), undefined, t);
  assert.equal(f.did('deleteMessage'), 0);
});

test('одно слово, отредактированное в рекламу, удаляется', async () => {
  const f = fakes();
  assert.equal(await guard(say(1, 'мяяяу'), f.deps), false);
  assert.equal(await guard(say(1, SPAM[0]), f.deps), true);
  assert.equal(f.did('deleteMessage'), 1);
  assert.equal(await guard(say(1, SPAM[0]), f.deps), true);
  assert.equal(f.did('deleteMessage'), 1);
});

test('скрины 1.01: реклама 18+ и «юsдт» с латинской буквой', () => {
  for (const t of [
    'Фантазировал как подруга жены стонала от тебя, а может твоя жена от другого при тебе, заходи ко мне или пиши, сам все увидишь',
    'Фантазировал как бы подруга жены стонала  от тебя, все фантазий теперь ты можешь увидеть, заходи или пиши',
    'Подскажите, кто может продать юsдт за наличные, напишите в личку, скамеры мимо'
  ]) assert.ok(AUTO.has(spamReason(msg(t))), t);
  assert.equal(spamReason(msg('Всю жизнь фантазировала о домике у моря, пиши, если знаешь такой')), undefined);
});
