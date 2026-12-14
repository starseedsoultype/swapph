// Правила антиспама для @baraholka_phangan. За основу взяты правила бота PhanganHelp (чат @kophangan).
// Причины из AUTO в боевом режиме бот удаляет сам, остальные только присылает на проверку.
export const AUTO = new Set(['реклама VPN', 'реклама BIEDRONKA24', 'набор в команду за доход', 'продажа рекламы в чатах', 'реклама наркотиков', 'вербовка на мутный заработок']);

// Греческие и похожие знаки, которыми спамеры подменяют русские буквы.
const GREEK = {α: 'а', ο: 'о', σ: 'о', κ: 'к', ρ: 'р', ε: 'е', π: 'п', '∏': 'п', λ: 'л', ω: 'ш', ɯ: 'ш', τ: 'т', χ: 'х', γ: 'у', μ: 'м', δ: 'д', '∂': 'д'};
const LATIN = {a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у'};

// Возвращает текст «обычными буквами» и число слов, где русские буквы смешаны с греческими.
export function normalize(raw) {
  // NFKD раскладывает й и ё на букву и значок; значки и ударения убираем, поэтому й = и, ё = е.
  const lower = String(raw || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  let disguised = 0;
  const text = lower.replace(/[\p{L}∏∂]+/gu, word => {
    if (!/[а-я]/u.test(word)) return word;
    if ([...word].some(c => GREEK[c])) disguised++;
    return [...word].map(c => GREEK[c] || LATIN[c] || c).join('');
  });
  return {text, disguised};
}

const COIN = /(?<![а-яa-z])(?:юсдт|usdt|usdт|тезер|tether)/u;
const DEAL = /куп(?:лю|ить|им|ает)|покуп|приобр|прода|обмен|меня(?:ю|ет|ем)|(?:по|раз)менять|ищу|ищем|нужн|надо|есть|напиш|пишите|возьму|отдам|интересует|\b(?:buy|sell|exchange)\b/u;
const AD = /база\s+чатов|лидов\s+в\s+день|(?<![а-я])дропы|рассылк[а-я]*\s+по\s+чатам/u;
const VPN = /(?<![а-яa-z])(?:vpn|впн)/u;
const FREE = /бесплатн|\bfree\b/u;
const PUSH = /берите|кому надо|забирай|переходи|подключай/u;

// Для этих двух видов нужны минимум два признака сразу, чтобы не задеть объявления жителей.
const JOB = [/набор в команду/u, /людеи в связку/u, /трафик (?:даем|предоставляем)/u, /ежедневные выплаты/u,
  /доход от [\d\s-]+\$? ?в день/u, /работа под процент/u,
  // «Приглашаю на удалённую деятельность. От 1150 долларов в неделю. Пишите +»
  /приглаша[^\n]{0,60}деятельност/u,
  /от\s*\$?\s*\d[\d\s]*(?:долларов|\$|usd)\s*(?:в|за)\s*(?:неделю|день|месяц)/u,
  /пишите\s*[«"']?\s*\+/u];
const PROMO = [/размещение (?:вашеи )?рекламы/u, /в тематических чатах/u, /подбор чатов/u,
  /продвижение товаров[^\n]*\n?[^\n]*(?:каналов|ботов)/u, /количество\s+публикации/u];
const SHADY = [/(?<![а-я])темк(?:а|е|у|и|ои)(?![а-я])/u, /деликатн/u, /циферк/u, /смелость/u,
  /редкая возможность|возможность редкая/u];
const twoOf = (list, text) => list.filter(re => re.test(text)).length >= 2;

// Жаргон наркотиков ловим только вместе с приглашением купить. «Мяу» одно не считается.
const DRUG = /(?<![а-я])(?:кокс|кокаин|меф|мефедрон|амфетамин|экстази|мдма|гашиш)(?![а-я])|(?<![a-z])(?:mdma|cocaine)(?![a-z])/u;
const OFFER = /обращаи|пиши|есть\s+все|в наличии|доставк|прода[мюе]/u;

// message — сообщение Telegram. Возвращает причину или undefined.
export function spamReason(message) {
  const own = message.text || message.caption || '';
  // Реклама часто сидит в цитате из чужого канала, а не в самом тексте.
  const quoted = message.quote?.text || '';
  const {text, disguised} = normalize(own + '\n' + quoted);
  if (!text.trim()) return;
  if (DRUG.test(text) && OFFER.test(text) && text.length <= 250) return 'реклама наркотиков';
  if (twoOf(SHADY, text)) return 'вербовка на мутный заработок';
  if (twoOf(JOB, text)) return 'набор в команду за доход';
  if (twoOf(PROMO, text)) return 'продажа рекламы в чатах';
  if (COIN.test(text) && DEAL.test(text) && text.length <= 250) return 'покупка или продажа USDT';
  if (AD.test(text)) return 'реклама баз, крипты, дропов';
  if (disguised >= 3) return 'подмененные буквы';
  if (VPN.test(text) && FREE.test(text) &&
      (PUSH.test(text) || message.external_reply || message.forward_origin)) return 'реклама VPN';
  if (/biedronka\s*24/u.test(text)) return 'реклама BIEDRONKA24';
}
