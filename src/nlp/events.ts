/**
 * Event extraction.
 *
 * The old engine answered "which companies are in this text". That is a lookup,
 * not understanding. This answers four harder questions:
 *
 *   what happened        -> event type, from trigger phrases
 *   to whom              -> actor vs counterparty
 *   how big              -> amount, normalised to USD millions
 *   so what              -> direction of effect, per entity
 *
 * Deliberately rules-driven rather than a model. Financial event language is
 * unusually formulaic ("bags order", "receives approval", "slapped with
 * penalty"), rules are auditable - you can always say why a label was applied,
 * which matters when the output is pointed at money - and they cost nothing to
 * run across thousands of articles. The LLM layer sits on top for the handful
 * of stories where nuance actually pays.
 */

export type EventType =
  | "order-win" | "m&a" | "fundraise" | "earnings" | "approval" | "enforcement"
  | "expansion" | "management" | "debt" | "legal" | "product" | "stake-change"
  | "guidance" | "policy" | "order-cancel" | "deal-off" | "other";

export type Direction = "positive" | "negative" | "mixed" | "neutral";

export interface EventDef {
  type: EventType;
  label: string;
  triggers: RegExp[];
  /** Effect on the company the story is about. */
  polarity: Direction;
  /** Base materiality 0-1, before size and source adjustments. */
  weight: number;
}

/** "Profit rises 20%": a reported move (tells results from forward-looking guidance). */
const REPORTED_NUMBERS = /\b(profit|revenue|net (profit|loss)|PAT|EBITDA)\b[^.]{0,30}\b(ris(e|es)|jump(s|ed)?|surge(s|d)?|fall(s)?|decline(s|d)?|drop(s|ped)?|up|down|grew|grow(s|th))\b[^.]{0,20}\d/i;

/** "Q2 profit", "FY26 revenue": a period plus a figure. */
const PERIOD_FIGURE = /\b(Q[1-4](\s?FY\d{2})?|quarter(ly)?|half[- ]year|annual|FY\d{2})\b[^.]{0,40}\b(results?|profit|revenue|earnings|PAT|EBITDA|net (profit|loss)|topline|bottomline|orders|order inflow|sales)\b/i;

/** Weak m&a cues: they only count when nothing more specific fired. */
const LONE_MERGER = /\bmerger\b/i;
const MONEY_DEAL = /\b(crore|cr|billion|bn|million)\s+(?:(?!block\b|bulk\b)\w+\s+){0,2}deal\b(?!\s+(to|for)\s+(supply|build|deliver|provide|manufacture|install))/i;

export const EVENTS: readonly EventDef[] = [
  // "Tata Steel scraps Rs 28,000-cr APL Apollo asset sale" is a deal falling
  // apart, not a deal: it must not score like an acquisition.
  { type: "deal-off", label: "Deal called off", polarity: "negative", weight: 0.95, triggers: [
    /\b(scrap\w*|call(s|ed|ing)? off|terminat\w+|withdr[ae]w\w*|abandon\w*|cancel\w*|drop(s|ped)?|walk(s|ed)? away from|pull(s|ed)? out of)\b[^.]{0,60}\b(deal|acquisition|merger|asset sale|stake (sale|purchase)|takeover|open offer|buyout)\b/i,
    /\b(deal|acquisition|merger|asset sale|takeover|open offer|buyout)\b[^.]{0,30}\b(scrapped|called off|terminated|withdrawn|abandoned|cancelled|canceled|falls? through|collapses?)\b/i,
  ]},
  { type: "order-cancel", label: "Order or contract cancelled", polarity: "negative", weight: 0.9, triggers: [
    /\b(terminat\w+|cancel\w+|scrap\w+|revok\w+|withdraw\w*)\b[^.]{0,50}\b(orders?|contracts?|LoAs?|tenders?|letters? of (award|intent))\b/i,
    /\b(orders?|contracts?|LoA)\b[^.]{0,30}\b(terminated|cancelled|canceled|scrapped|revoked)\b/i,
  ]},
  { type: "order-win", label: "Order or contract win", polarity: "positive", weight: 0.85, triggers: [
    /\bto (build|supply|deliver|manufacture)\b[^.]{0,50}\bfor (the )?(Indian )?(Navy|Army|Air Force|IAF|Railways|Coast Guard|Defen[cs]e Ministry|MoD)\b/i,
    /\b(bag(s|ged|ging)?|win(s|ning)?|won|secur(e|es|ed|ing)|receiv(e|es|ed|ing)|award(ed)?|clinch(es|ed)?|land(s|ed)?)\b[^.]{0,60}\b(orders?|contracts?|tenders?|projects?|mandates?|LoAs?|letters? of (award|intent)|work orders?)\b/i,
    /\b(orders?|contracts?|tenders?|projects?)\b[^.]{0,40}\b(award(ed)?|bagged|won|secured|granted)\b/i,
    /\b(order|contract|project|deal)\s+wins?\b/i,
    /\bsign(s|ed|ing)?\b[^.]{0,50}\b(deals?|contracts?)\b[^.]{0,25}\bfor\b/i,
    /\b(contracts?|deals?) signed\b/i,
    /\bemerge(s|d)? as (the )?(lowest bidder|L1)\b/i,
    /\b(declared|emerges?|is|as) L1\b|\bL1 (bid|bidder)\b/,
    /\b(lowest bidder|L-?1 bidder)\b/i,
    /\b(gets?|got|obtain\w*|bags?)\b[^.]{0,40}\b(orders?|contracts?|LoA|letter of award)\b/i,
    /\b(win\w*|won|bag\w*|secur\w+|sign\w*|clinch\w*)\b[^.]{0,60}\bdeals?\b[^.]{0,20}\b(to|for) (supply|build|deliver|provide|manufacture|install)\b/i,
    /\bsign(s|ed|ing)?\b[^.]{0,50}\bcontracts?\b[^.]{0,10}\bwith\b/i,
    /\b(awarding|bagging|receiving|receipt) of (export |work )?orders?\b|\border\(s\)\s*\/\s*contract\(s\)/i,
    /\b(crore|cr|million|billion|bn|mn)\b[^.]{0,10}\b(orders?|contracts?)\s+from\b/i,
    /\b(missiles?|jets?|aircraft|fighters?|vehicles|warships?|ships|submarines?|helicopters?|drones?|radars?|howitzers|locomotives|coaches|wagons|buses|AI system|system)\b[^.]{0,40}\bdeal\b|\bdeal\b[^.]{0,20}\bfor\s+(?<![\d,])\d+\s+(?!crore|cr\b|lakh|million|billion|bn\b|mn\b|per\b|%)[A-Za-z]/i,
    /\bsigns?\b[^.]{0,40}\bcontracts?\b/i,
  ]},
  { type: "m&a", label: "Acquisition, merger or stake", polarity: "mixed", weight: 0.9, triggers: [
    /\b(acquir(e|es|ed|ing)|acquisition|takeover|merge(r|s|d)?|buy(s|out)?|to buy)\b[^.]{0,50}\b(stake|shares|business|unit|company|arm|subsidiary|assets)\b/i,
    /\b(to acquire|has acquired|completes acquisition|signs definitive agreement|share purchase agreement|scheme of arrangement)\b/i,
    /\b(open offer|amalgamation|demerger|slump sale)\b/i,
    LONE_MERGER,
    MONEY_DEAL,
    /(^|:\s*)Acquisitions?\b|\bacquisition of\b/im,
    /\b(buy|buys|bought|acquire\w*|pick(s|ed)? up)\b[^.]{0,25}\b\d+(\.\d+)?%\s+(stake\s+)?(of|in)\b/i,
    /\b(sell|sells|sold|divest\w*|hive\w* off|spin\w* off)\b[^.]{0,40}\b(unit|business|division|arm|subsidiary|plant)\b/i,
    /\binvest(s|ing)?\b[^.]{0,40}\bin\b[^.]{0,50}\b(arm|unit|subsidiary|business|startup)\b/i,
  ]},
  { type: "fundraise", label: "Fundraise", polarity: "mixed", weight: 0.62, triggers: [
    /\b(rais(e|es|ed|ing)|fundrais\w+|mobilis\w+)\b[^.]{0,40}\b(crore|cr|billion|million|lakh|funds?|capital)\b/i,
    /\b(QIP|qualified institutional placement|preferential (allotment|issue)|rights issue|FPO|IPO|follow[- ]on)\b/i,
    /\bboard (approves|approved|to consider)\b[^.]{0,40}\b(fund rais|raising|issue of (equity|shares))/i,
    /\b(secur\w+|rais\w+|bag\w*|gets?|receiv\w+)\b[^.]{0,30}\b(funding|investment from|from (\w+\s+){0,3}investors)\b/i,
    /\banchor (book|investors?|investment|round|portion)\b|\bcorpus\b|\blaunch\w* fund\b|\bfund (launch|close)\b/i,
    /\b(capital|equity|fund)[- ]?rais(e|es|ing)\b|\bfundrais(e|es|ing)\b/i,
  ]},
  { type: "earnings", label: "Results", polarity: "mixed", weight: 0.7, triggers: [
    /\b(H1|H2|Q[1-4]|half[- ]year(ly)?|nine[- ]month)\s+(revenue|results?|profit|net profit|PAT|EBITDA|earnings)\b/i,
    PERIOD_FIGURE,
    REPORTED_NUMBERS,
    /\b(beats?|miss(es|ed)?)\b[^.]{0,25}\b(estimates?|expectations?|street)\b/i,
    /\b(un)?audited (financial )?results\b|\bfinancial results\b/i,
  ]},
  { type: "approval", label: "Regulatory approval", polarity: "positive", weight: 0.75, triggers: [
    /\b(USFDA|US FDA|FDA|EMA|WHO|CDSCO|DCGI|CCI|NCLT|SEBI|RBI|TRAI|DGCA)\b[^.]{0,50}\b(approv\w+|nod|clearance|clear(s|ed)|green ?light|grant(s|ed)?|licen[cs]e)\b/i,
    /\b(receiv\w+|get(s)?|secur\w+|obtain\w+)\b[^.]{0,40}\b(approval|nod|clearance|licen[cs]e|certification|patent)\b/i,
    /\b(ANDA|NDA|tentative approval|final approval|EUA)\b[^.]{0,30}\bapprov/i,
    /\b(EIR|establishment inspection report)\b/,
  ]},
  { type: "enforcement", label: "Penalty or regulatory action", polarity: "negative", weight: 0.8, triggers: [
    /\b(GST|tax|ED|CBI|SFIO|DGGI)\s+(probe|investigation|search|raid)\b/i,
    /\bpays?\b[^.]{0,30}\b(dues|penalty|fine|interest and penalty)\b/i,
    /\b(penalt\w+|fine(s|d)?|show[- ]cause|notice|ban(s|ned)?|suspend\w+|revok\w+|strictures?|sanction\w+)\b[^.]{0,50}\b(SEBI|RBI|USFDA|FDA|CCI|ED|income tax|GST|NCLT|court|regulator|ministry)\b/i,
    /\b(SEBI|RBI|USFDA|FDA|CCI|ED|GST|DRI|CBI)\b[^.]{0,50}\b(penalt\w+|fine(s|d)?|bars?|barred|action against|raid(s|ed)?|search(es)?|summons|observations?|Form 483|warning letter|import alert)\b/i,
  ]},
  { type: "expansion", label: "Capex or expansion", polarity: "positive", weight: 0.65, triggers: [
    /\bexpansion plans?\b/i,
    /\bset(s|ting)? up\b[^.]{0,60}\b(plant|facility|unit|factory|manufacturing)\b/i,
    /\b(invest(s|ment|ing)?|capex|set(s|ting)? up|commission\w+|expan\w+(?![^.]{0,30}\bstake)|new (plant|facility|factory|unit|capacity|line))\b[^.]{0,50}\b(crore|cr|billion|million|MW|GW|tonnes?|TPA|MTPA|units?)\b/i,
    /\b(greenfield|brownfield|foundation stone|ground[- ]breaking|capacity (addition|expansion)|final investment decision)\b/i,
    /\b(crore|cr|billion|million|bn|mn)\b[^.]{0,15}(?<!anchor\s)\b(investment|capex|expansion)\b(?!\s+(from|by)\b(?!\s+(20\d\d|FY)))/i,
    /\b(crore|cr|billion|million|bn)\b[^.]{0,25}\b(data cent(er|re)s?|plant|facility|factory|campus|hub|refinery|terminal)\b/i,
    /\b(plans?|to open|adds?|opens?|launch\w*)\b[^.]{0,30}\b(more|new)\b[^.]{0,20}\b(screens|stores|outlets|branches|plants|facilities|data cent(er|re)s|showrooms)\b/i,
    /\b(plans?|eyes|announc\w+|unveil\w+)\b[^.]{0,30}\bexpansion\b/i,
    /\b(surpass\w*|cross\w*|reach\w*|eyes|target\w*|boost\w*)\b[^.]{0,30}\b(mtpa|capacity|million tonnes)\b/i,
    /\bopen(s|ed)?\b[^.]{0,30}\b(plant|facility|factory|manufacturing unit)\b/i,
    /\b(MTPA|MW|GW|TPA|tonnes)\b[^.]{0,15}\bexpansion\b/i,
    /\b(crore|cr|billion|bn|million)\b[^.]{0,40}\b(MoUs?|memorand(um|a) of understanding|pacts?)\b|\b(MoUs?|pacts?)\b[^.]{0,40}\b(crore|cr|billion|bn)\b/i,
    /\b(expand\w*|open\w*|launch\w*)\b[^.]{0,40}\b(first|new|flagship)\b[^.]{0,30}\b(store|showroom|outlet|office|campus)\b/i,
    /\bexpand\w*\b[^.]{0,30}\b(retail )?(presence|footprint)\b/i,
    /\bcommit\w*\b[^.]{0,30}\b(crore|cr|billion|bn|million)\b[^.]{0,30}\b(capacity|plant|facility|expansion)\b/i,
    /\bexpand\w*\b[^.]{0,20}\b(factory|plant|facility|capacity)\b|\bto expand (in|into|across)\b/i,
    /\b(port|airport|terminal|plant|capacity|network) expansion\b/i,
  ]},
  { type: "management", label: "Management change", polarity: "neutral", weight: 0.64, triggers: [
    /\bassumes? (charge|office)\b/i,
    /\b(appoint\w+|nam(es|ed)|elevat\w+|resign\w+|step(s|ping) down|quit(s)?|exits?|take(s)? over as)\b[^.]{0,40}\b(CEO|CFO|MD|managing director|chairman|chairperson|director|CTO|COO|president)\b/i,
    /\b(CEO|CFO|MD|managing director|chairman)\b[^.]{0,30}\b(resign\w+|appoint\w+|quits?|exits?|steps? down)\b/i,
  ]},
  { type: "debt", label: "Debt or rating", polarity: "mixed", weight: 0.55, triggers: [
    /\b(muni|municipal) (bond|deal|sale)s?\b/i,
    /\bdebt\b[^.]{0,15}\b(may|could|will|to|set to|seen)\s+(rise|climb|swell|fall|decline|hit)\b/i,
    /\b(secur\w*|rais\w*|avail\w*|gets?|obtain\w*)\b[^.]{0,30}\b(term )?loans?\b/i,
    /\b(CRISIL|ICRA|CARE Ratings|India Ratings|Moody'?s|S&P|Fitch)\b[^.]{0,50}\b(upgrad\w+|downgrad\w+|rating|outlook|affirm\w+|revis\w+)\b/i,
    /\b(NCD|bond(s)?|debenture|term loan|refinanc\w+|repay\w+|prepay\w+|default\w*|debt reduction)\b[^.]{0,40}\b(crore|cr|billion|million|issue|raise)\b/i,
    /\bdebt[- ]free\b|\braise debt\b|\b(dollar|debut|green|masala|perpetual|AT1|tier[- ]?2)\s+bonds?\b/i,
    /\b(credit (metrics|profile|rating)|ratings?)\b[^.]{0,60}\b(Moody'?s|Fitch|CRISIL|ICRA|CARE Ratings|India Ratings)\b/i,
  ]},
  { type: "legal", label: "Legal or insolvency", polarity: "negative", weight: 0.7, triggers: [
    /\bordered to (refund|pay|compensate)\b/i,
    /\b(data |security )?breach\b|\bcyber ?attack\b|\bhack(ed|ing)?\b|\bdata leak\b/i,
    /\b(lawsuit|sue(s|d)?|litigation|arbitration|tribunal|insolvency|bankruptcy|IBC|liquidation|winding up|contempt)\b/i,
    /\b(NCLT|NCLAT|Supreme Court|High Court)\b[^.]{0,40}\b(order|ruling|verdict|plea|petition|stay)\b/i,
    /\b(HC|SC|NCLT|NCLAT|SAT|DOJ)\b(?!\s+[A-Z][a-z]+(’|')s\b)/,
    /\b(prosecution|ruling|verdict|judg(e)?ment|bail|lawsuit|dispute|arbitral|indict\w*|convict\w*)\b/i,
  ]},
  { type: "product", label: "Product or launch", polarity: "positive", weight: 0.4, triggers: [
    /\b(launch\w+|unveil\w+|introduc\w+|roll(s|ed)? out|debut(s|ed)?)\b[^.]{0,40}\b(product|service|platform|model|variant|range|app|brand|offering)\b/i,
  ]},
  { type: "stake-change", label: "Stake or block deal", polarity: "mixed", weight: 0.66, triggers: [
    /\bdispos(es?|ed|al of)\b[^.]{0,20}\bshares\b/i,
    /\b(share|equity|stock)\s+buy-?backs?\b|\bbuy-?backs?\s+(offer|of shares|programme|program|plan|proposal|opens?|closes?|at|worth|price|record date|to (open|close))\b|\b(consider|mull|approv|announc|launch|first-ever)\w*\b[^.]{0,30}\bbuy-?back\b|\bbuy-?back\b[^.]{0,30}\b(crore|cr|million|billion)\b/i,
    /\b(block deal|bulk deal|promoter(s)? (sell|sold|buy|bought|pledg\w+|rais\w+)|stake (sale|buy|purchase|increase|cut))\b/i,
    /\b(FII|FPI|DII|mutual fund)s?\b[^.]{0,30}\b(buy|bought|sell|sold|increase|cut|rais\w+|trim\w+)\b[^.]{0,20}\bstake\b/i,
    /\b(offload\w*|sell\w*|sold|trim\w*|reduc\w+|cut\w*|divest\w*|dilut\w+|pare\w*|hike\w*|increas\w+|expand\w*|rais\w+|boost\w*|ups?)\b[^.]{0,40}\bstakes?\b/i,
  ]},
  { type: "guidance", label: "Guidance or outlook", polarity: "mixed", weight: 0.6, triggers: [
    /\b(guidance|outlook|forecast|target)\b[^.]{0,40}\b(rais\w+|cut(s)?|lower\w+|upgrad\w+|downgrad\w+|maintain\w+|reiterat\w+)\b/i,
    /\b(expects?|sees?|projects?)\b[^.]{0,30}\b(revenue|growth|margin|demand)\b[^.]{0,30}\b(\d+%|\d+ per cent)/i,
    /\b(targets?|eyes|aims?|looks?|sees|guid\w+|expects?|projects?)\b[^.]{0,40}\b(revenue|EBITDA|profit|PAT|sales|turnover|margins?)\b[^.]{0,40}\b(FY\d{2}|by 20\d\d|growth)\b/i,
    /\b(revenue|EBITDA|profit|PAT|margins?|sales)\b[^.]{0,30}\bguid(ed|ance)\b/i,
    /\b(targets?|aims?|eyes)\b[^.]{0,30}\b(in|by) FY\d{2}\b|\bsets?\b[^.]{0,30}\btargets\b/i,
  ]},
  { type: "policy", label: "Policy or government action", polarity: "mixed", weight: 0.5, triggers: [
    /\b(cabinet|government|ministry|parliament|budget|GST council|RBI policy|MPC)\b[^.]{0,50}\b(approv\w+|announc\w+|clear\w+|notifi\w+|scheme|incentive|subsid\w+|duty|tariff|rate)\b/i,
    /\b(PLI|production linked incentive|import duty|export duty|anti[- ]dumping|safeguard duty|FDI (norms|policy))\b/i,
    /\b(RBI|SEBI|IRDAI|PFRDA)\b[^.]{0,90}\b(Directions|Circular|Guidelines|Master Direction|Amendment)\b/,
    /\b(propos\w+|impos\w+|hik\w+|slap\w*|cut\w*|levy|levies|raises?)\b[^.]{0,30}\b(tariffs?|duty|duties)\b/i,
    /\ballocat\w+\b[^.]{0,50}\bbudget\b|\bbudget\b[^.]{0,40}\ballocat\w+/i,
    /\b(tariffs?|levies|customs duty)\b/i,
    /\b(RBI|SEBI|PNGRB|TRAI|CERC|IRDAI|DGFT|MeitY)\b[^.]{0,40}\b(eases?|tightens?|proposes?|sets?|caps?|mandates?|allows?|issues?|norms|rules|framework|guidelines)\b/,
    /(?<![A-Z][\w&.]*\s)\b(India|Centre|Govt|Government)\b(?!\s+(Ltd|Limited|Inc)\b)[^.]{0,30}\b(approves?|pushes|orders|extends|announces?|notif\w+|mandates?|explores?|proposes?|launch\w*|to deepen)\b/,
    /\b(Karnataka|Maharashtra|Tamil Nadu|Gujarat|Haryana|Assam|Kerala|Punjab|Rajasthan|Odisha|Telangana|Andhra Pradesh|Uttar Pradesh|West Bengal|Bihar|Madhya Pradesh|Delhi)(?=\s+(govt|government|cabinet|Govt|Government|Cabinet|CM|[Aa]nnounc\w*|[Aa]pprov\w*|[Ss]ign\w*|[Ii]nk\w*|[Tt]o|[Ee]xplor\w*|[Ll]aunch\w*|[Pp]lans?|[a-z])|,|’|')[^.]{0,30}\b(government|govt|cabinet|announces?|approves?|explores?)\b/,
    /\b(RBI|SEBI|Sebi|Fed|Federal Reserve|ECB|OPEC\+?|central bank)\b[^.]{0,60}\b(auction|rate (hike|cut)|hike|production targets?|rules?|rulebook|norms|repo|liquidity|targets)\b/,
    /\b(votes?|moves?) to (ease|tighten|ban|allow|scrap|relax)\b/i,
    /\b(bilateral|free[- ]trade (deals?|agreements?|pacts?)|FTAs?)\b|\bto deepen cooperation\b|\bcooperation in\b/i,
    /\b(new|draft|proposed|takedown|amended)\s+(\w+\s+)?(law|bill|rules|ordinance)\b/i,
    /\b(TRAI|Trai|SEBI|Sebi|RBI|GST|CBDT|CBIC|MoRTH|NHAI|IRDAI|DGCA|FSSAI|watchdog|regulator|Centre|Govt|CM)\b[^.]{0,40}\b(rules?|code|norms|cap|caps|circular|framework|guidelines|warns?|okays?|clears?|nod|approves?|funds|bids)\b/,
    /\brules? change\b|\bnew rules?\b|\b(cancellation|compliance) rules\b/i,
  ]},
];

/* ------------------------------------------------------------------ */
/* Amounts                                                             */
/* ------------------------------------------------------------------ */

const INR_PER_USD = 88;

const AMOUNT_RE =
  /(?:(₹|rs\.?|inr|rupees|usd|us\$|s\$|a\$|c\$|sgd|aed|chf|swiss francs?|krw|jpy|¥|\$|€|£)\s*)?(\d[\d,]*(?:\.\d+)?)[\s-]*(lakh crore|lakh-crore|lakh cr\b|thousand crore|crore|cr\b|lakh|billion|bn\b|b\b(?=\s*(?:to\b|-|–)?\s*(?:\d[\d,.]*\s*b\s*)?rupees)|million|mn\b|trillion|tn\b|m\b)/gi;

/**
 * A number is a valuation only when the cue is immediately adjacent to it.
 * In "raises Rs 500 crore at a valuation of Rs 10,000 crore" the word
 * "valuation" sits after the first number but belongs to the second, so a
 * loose proximity test mislabels the deal size. Anchor both patterns.
 */
const VALUATION_BEFORE =
  /\b(valuation of|valued at|market cap(?:itali[sz]ation)?(?: of)?(?:\s+\w+){0,2}|m-?cap(?: of)?|enterprise value(?: of)?|net worth(?: of)?|worth of|valu(?:e|es|ing)\b[^.]{0,40}\bat)\s*(?:about|around|nearly|over|roughly|some|approximately|an estimated)?\s*$/i;
/** "Orders valued at Rs 730 crore" - that's the order size, not a valuation. */
const DEAL_VALUED = /\b(orders?|contracts?|deals?|projects?|tenders?)\s+(valued at|worth)\s*(?:about|around|nearly|over|roughly)?\s*$/i;
/** An order book or backlog is a stock, not the size of today's event. */
const STOCK_BEFORE = /\b((order ?)?book|orderbook|backlog|order pipeline|AUM|assets under management|revenue|turnover|sales|profit|PAT|EBITDA|net (profit|loss)|loss|market size|annual (US )?sales)\b[^.\d:;|]{0,25}$/i;
const STOCK_AFTER = /^\s*(order ?book|orderbook|backlog)\b/i;
/** "200 million tonnes", "2.77 crore shares" - a count, not money. */
const NOT_MONEY_AFTER = /^\s*(tonnes?|tons?|mt\b|units?|shares?|users?|customers?|subscribers?|people|barrels?|doses?|sq\.? ?ft|square feet|vehicles?|cars?|downloads?|passengers?|households?|accounts?|policies|kwh|mwh)\b/i;
const VALUATION_AFTER = /^\s*(valuation|market cap|m-?cap|enterprise value)\b/i;

export interface Amount {
  raw: string;
  usdMillion: number;
  isValuation: boolean;
  /** Order book, revenue, profit - real money, but not the event's size. */
  isStock?: boolean;
  /** "₹5,000-10,000 crore": the low end, when the figure is the top of a range. */
  lowUsdMillion?: number;
}

const UNIT_MULTIPLIER: [RegExp, number][] = [
  // Value expressed in millions of whatever currency was written.
  [/^lakh[\s-]?cr(ore)?\b/, 1_000_000],
  [/^thousand crore/, 10_000],
  [/^crore|^cr$/, 10],
  [/^lakh/, 0.1],
  [/^trillion|^tn$/, 1_000_000],
  [/^billion|^bn$|^b$/, 1000],
  [/^million|^mn$|^m$/, 1],
];

/** Indian units are always rupees, whatever symbol precedes them. */
const INDIAN_UNIT = /^(lakh|crore|cr$|thousand crore)/;

function toUsdMillion(value: number, unit: string, currency: string | undefined): number {
  const u = unit.toLowerCase().trim();
  const mult = UNIT_MULTIPLIER.find(([re]) => re.test(u))?.[1];
  if (!mult) return 0;

  const inCurrencyMillions = value * mult;
  const isRupees = INDIAN_UNIT.test(u) || (currency ? /₹|rs|inr|rupee/i.test(currency) : false);
  if (currency && /€/.test(currency)) return inCurrencyMillions * 1.08;
  if (currency && /^(s\$|sgd)$/i.test(currency)) return inCurrencyMillions * 0.75;
  if (currency && /^a\$$/i.test(currency)) return inCurrencyMillions * 0.65;
  if (currency && /^c\$$/i.test(currency)) return inCurrencyMillions * 0.72;
  if (currency && /^aed$/i.test(currency)) return inCurrencyMillions * 0.272;
  if (currency && /£/.test(currency)) return inCurrencyMillions * 1.27;
  if (currency && /^(chf|swiss francs?|francs?)$/i.test(currency)) return inCurrencyMillions * 1.12;
  if (currency && /^(krw|won)$/i.test(currency)) return inCurrencyMillions / 1400;
  if (currency && /^(jpy|¥|yen)$/i.test(currency)) return inCurrencyMillions / 150;
  return isRupees ? inCurrencyMillions / INR_PER_USD : inCurrencyMillions;
}

/** Largest non-valuation amount in the text, in USD millions. */
export function extractAmount(text: string): Amount | null {
  const found: Amount[] = [];
  for (const m of text.matchAll(AMOUNT_RE)) {
    const [raw, symbol, num, unit] = m;
    let value = Number(num.replace(/,/g, ""));
    if (!Number.isFinite(value) || value <= 0) continue;
    // A bare "m" is only money right after a currency symbol ("$105m").
    if (/^m$/i.test(unit) && !symbol) continue;

    const before = text.slice(Math.max(0, m.index! - 60), m.index!);
    const after = text.slice(m.index! + raw.length, m.index! + raw.length + 40);
    // "200 million tonnes" is a count; "Rs 28,000-crore unit" (a business
    // unit) is money - a currency symbol settles it.
    if (!symbol && NOT_MONEY_AFTER.test(after)) continue;
    // "150 Billion Rupees", "25 billion rupees" - the currency comes after.
    let currency = symbol;
    const word = /^[\s-]*(rupees?|inr|dollars?|usd|euros?|won|yen|swiss francs?|francs?)\b/i.exec(after);
    if (!currency && word) currency = /rupee|inr/i.test(word[1]) ? "inr" : /euro/i.test(word[1]) ? "€"
      : /won|yen|franc/i.test(word[1]) ? word[1].toLowerCase().replace(/s$/, "") : "$";
    // "USD 350-400 billion", "Rs 1,000-1,200 crore": the currency sits before the range.
    if (!currency) {
      const range = /(₹|rs\.?|inr|usd|us\$|\$|€|£|chf)\s*[\d.,]+\s*(?:-|–|to)\s*$/i.exec(before);
      if (range) currency = range[1];
    }
    // "100-million-tonne capacity", "24 million jobs": a million or billion
    // with no currency anywhere is a count. (Crore and lakh are rupees by
    // default in Indian copy, so they stay.)
    if (!currency && !INDIAN_UNIT.test(unit.toLowerCase())) {
      const wordAfterRange = /^\s*(?:to|-|–)\s*\d[\d,.]*\s*(?:billion|bn|million|mn|b)\s+(rupees?|inr|dollars?|usd)\b/i.exec(after);
      if (!wordAfterRange) continue;
      currency = /rupee|inr/i.test(wordAfterRange[1]) ? "inr" : "$";
    }
    // "70 lakh Swiggy shares": a count of shares, not money.
    if (!symbol && /^\s*(?:[A-Z][\w&.-]*\s+){0,2}(shares?|units?|tonnes?)\b/.test(after)) continue;
    // "Rs 120 crore per train" for "80 trains" - multiply out, or drop it.
    const per = /^\s*(?:per|each|a|\/)\s+([a-z]+?)s?\b/i.exec(after);
    if (per && !/^(year|annum|month|day|share|cent|unit)$/i.test(per[1])) {
      const n = new RegExp(`(\\d[\\d,]*)\\s+(?:[A-Za-z-]+\\s+){0,3}${per[1]}s\\b`, "i").exec(text);
      if (!n) continue;
      value *= Number(n[1].replace(/,/g, ""));
    }
    const isValuation = (VALUATION_BEFORE.test(before) && !DEAL_VALUED.test(before)) || VALUATION_AFTER.test(after);
    const isStock = STOCK_BEFORE.test(before) || STOCK_AFTER.test(after);

    const usdMillion = toUsdMillion(value, unit, currency);
    // "₹5,000-10,000 crore": keep the low end so a summary doesn't overstate it.
    const lowM = /(\d[\d,]*(?:\.\d+)?)\s*(?:-|–|to)\s*$/i.exec(before);
    // "FY2021-13,000 crore": a four-digit year is not the low end of a range.
    const low = lowM && !/^(19|20)\d\d$/.test(lowM[1]) ? Number(lowM[1].replace(/,/g, "")) : NaN;
    // The currency must sit before the whole range ("₹5,000-10,000 crore"), so
    // a figure with its own symbol ("FY21-₹13,000 crore") is no range.
    const lowUsdMillion = !symbol && Number.isFinite(low) && low > 0 && low < value && low >= value / 10 ? toUsdMillion(low * (value / Number(num.replace(/,/g, ""))), unit, currency) : undefined;
    if (usdMillion > 0) found.push({ raw: raw.trim(), usdMillion, isValuation, isStock, ...(lowUsdMillion ? { lowUsdMillion } : {}) });
  }
  if (!found.length) return null;
  const deal = found.filter((f) => !f.isValuation && !f.isStock);
  // A valuation or an order book is never the size of the event.
  const pool = deal;
  if (!pool.length) return null;
  return pool.reduce((a, b) => (b.usdMillion > a.usdMillion ? b : a));
}

/* ------------------------------------------------------------------ */

export interface DetectedEvent {
  type: EventType;
  label: string;
  polarity: Direction;
  weight: number;
  /** The phrase that fired, so a human can check the call. */
  trigger: string;
  confidence: number;
}

/** Counterparty: who the order came from, who is being acquired, who acted. */
const COUNTERPARTY_RE =
  /\b(?:[Ff]rom|[Bb]y|[Ww]ith|[Aa]gainst|[Aa]warded [Bb]y|[Rr]eceived [Ff]rom)\s+((?:the\s+)?(?:[A-Z][\w&.'-]*(?:\s+(?:of|the|and|&)?\s*)?){1,5})/;

const DEAL_REVISED =
  /\b(revis(ed|es|ion|ing)|restructur\w+|renegotiat\w+|rework\w*|re-?jig\w*|redr[ae]w\w*|tweak\w*|scal(ed|es|ing) (back|down)|pare[sd]? (back|down)|trim(s|med)?|cuts? (its |the )?(stake|holding) (purchase|acquisition|buy)|smaller stake|reduced stake|amend(ed|s|ment))\b/i;

/** Headlines whose subject is the market or an industry, not a company. */
const AGGREGATE_HEAD =
  /^\W*(FPIs?|FIIs?|DIIs?|Foreign (portfolio )?investors?|NBFCs|Banks (and financials|lead)|Listed (cos|companies)|Private [Ii]nvestment|Indian capital markets?|India(’|')s equity market|Mutual funds?|MFs|Corporates|Indian (companies|firms|startups)|[A-Z][a-z]+ industry|[A-Z][a-z]+ sector)\b/;
/** Headlines that open with a government, regulator or official. */
/** "MP gets Rs 53,000 crore investment proposals", "TN inks Rs 58,214 crore deals",
 *  "PLI schemes attract Rs 2.40 lakh crore": a state or a scheme is the subject. */
const STATE_HEAD = new RegExp(String.raw`^\W*(Andhra Pradesh|AP|Arunachal|Assam|Bihar|Chhattisgarh|Goa|Gujarat|Haryana|Himachal|Jharkhand|Karnataka|Kerala|Madhya Pradesh|MP|Maharashtra|Manipur|Meghalaya|Mizoram|Nagaland|Odisha|Punjab|Rajasthan|Sikkim|Tamil Nadu|TN|Telangana|Tripura|Uttar Pradesh|UP|Uttarakhand|West Bengal|Bengal|Delhi|J&K|Jammu and Kashmir|PLI schemes?|PLI|The Centre|Centre|States?|India)(?:(?:’|')s)?\s+(gets?|got|attracts?|attracted|inks?|inked|signs?|signed|receives?|received|draws?|drew|secures?|secured|bags?|bagged|records?|recorded|clears?|cleared|approves?|approved|targets?|eyes|woos|lures?|announces?|announced|unveils?|plans?|sees?|saw|logs?|logged)\b`);

const GOV_HEAD =
  /^\W*(India(’|')s [A-Z]\w* (PLI|policy|scheme)|Centre|Centre(’|')s|Govt|Government|Cabinet|Parliament|Ministry|RBI|SEBI|Sebi|Fed|Fed(’|')s|Federal Reserve|OPEC\+?|DIPAM|Switzerland|[A-Z]\w+ (Minister|Secretary|governor)|(Karnataka|Maharashtra|Tamil Nadu|Gujarat|Haryana|Assam|Kerala|Punjab|Rajasthan|Odisha|Telangana|Uttar Pradesh)(?=\s+(govt|government|cabinet|Govt|Government|Cabinet|CM|[Aa]nnounc\w*|[Aa]pprov\w*|[Ss]ign\w*|[Ii]nk\w*|[Tt]o|[Ee]xplor\w*|[Ll]aunch\w*|[Pp]lans?|[a-z])|,|’|'))\b(?![^.]{0,25}\b(Ltd|Limited)\b)/;

export function detectEvents(rawText: string): DetectedEvent[] {
  // Triggers use [^.] to stay inside one sentence; decimals ("Rs 11.65 crore")
  // and abbreviations ("Rs.") would otherwise end the sentence early.
  const text = rawText.replace(/(\d)\.(\d)/g, "$1,$2").replace(/\b(Rs|No|Ltd|Co|Inc|Pvt|St|Mr|Ms|Dr)\./gi, "$1")
    // idioms and names that only look like events
    .replace(/\b(rais\w*|up(s|ped)?|high) the stakes\b|\bstakes are high\b/gi, " ")
    .replace(/\b(Infrastructure |Infra )?Investment Trust\b/g, "Trust");
  const hits: DetectedEvent[] = [];
  for (const def of EVENTS) {
    for (const re of def.triggers) {
      const m = re.exec(text);
      if (!m) continue;
      hits.push({
        type: def.type,
        label: def.label,
        polarity: def.polarity,
        weight: def.weight,
        trigger: m[0].slice(0, 120).replace(/\s+/g, " ").trim(),
        confidence: 0,
      });
      break; // one hit per type is enough
    }
  }

  // "...as deal revised": no trigger fires on a revision alone.
  const DEAL_NOUN = /\b(deal|acquisition|merger|asset sale|stake (sale|purchase)|takeover|open offer|buyout|transaction)\b/i;
  if (!hits.some((h) => h.type === "m&a" || h.type === "deal-off")) {
    const m = new RegExp(`${DEAL_NOUN.source}[^.]{0,40}${DEAL_REVISED.source}|${DEAL_REVISED.source}[^.]{0,40}${DEAL_NOUN.source}`, "i").exec(text);
    if (m) {
      const ma = EVENTS.find((d) => d.type === "m&a")!;
      hits.push({ type: "m&a", label: "Deal revised", polarity: "neutral", weight: ma.weight, trigger: m[0].slice(0, 120), confidence: 0 });
    }
  }

  if (!hits.length) return [];

  const head = text.split("\n")[0] ?? "";
  const drop = (...types: EventType[]) => {
    for (const t of types) { const i = hits.findIndex((h) => h.type === t); if (i >= 0) hits.splice(i, 1); }
  };
  const COMPANY_EVENTS: EventType[] = ["fundraise", "expansion", "m&a", "stake-change", "earnings", "order-win", "product", "debt"];
  const lead = head.replace(/^[^:]{1,22}:\s+(?=\S)/, ""); // "Budget 2027: Aluminium industry..."
  // Market-wide statistics ("FPI inflows hit record", "NBFCs raise ₹635 bn
  // across 24 IPOs", "cement industry to invest") are not a company's event.
  if (AGGREGATE_HEAD.test(head) || AGGREGATE_HEAD.test(lead)) drop(...COMPANY_EVENTS);
  // A government or regulator doing something is policy, even when it
  // involves crores ("Karnataka announces ₹700 crore skill centres").
  // A government signing a contract with a company is that company's order.
  if (GOV_HEAD.test(head) || STATE_HEAD.test(lead)) {
    drop(...COMPANY_EVENTS.filter((t) => t !== "order-win"));
    if (!hits.length || (hits.every((h) => h.type !== "policy") && !hits.some((h) => h.type === "order-win"))) {
      const pol = EVENTS.find((d) => d.type === "policy")!;
      hits.push({ type: "policy", label: pol.label, polarity: pol.polarity, weight: pol.weight, trigger: head.slice(0, 80), confidence: 0 });
    }
  }
  // Weak m&a cues ("merger" alone, "₹X crore deal") give way to anything
  // more specific: "NCLT approves merger" is an approval, "₹2,312 crore deal
  // with HAL for Dornier aircraft" an order, "₹3,188 crore block deal" a block deal.
  const ma = hits.find((h) => h.type === "m&a");
  if (ma && (LONE_MERGER.test(ma.trigger) && ma.trigger.trim().length <= 8 || MONEY_DEAL.test(ma.trigger))
      && hits.some((h) => h.type !== "m&a")) drop("m&a");
  // "As Defence Ministry signs Rs 767 crore deal with BEML": a government
  // contract anywhere in the headline is the company's order, not a deal.
  const govDeal = /\b(Defen[cs]e Ministry|Ministry of Defen[cs]e|MoD|Centre|Govt|Government|Indian (Army|Navy|Air Force|Railways)|Coast Guard|NHAI|Railways)\b[^.]{0,20}\b(signs?|inks?)\b[^.]{0,40}\b(deal|contract|pact)\s+with\b/i.exec(head);
  if (govDeal && hits.some((h) => h.type === "m&a") && !hits.some((h) => h.type === "order-win")) {
    drop("m&a");
    const ow = EVENTS.find((d) => d.type === "order-win")!;
    hits.push({ type: "order-win", label: ow.label, polarity: ow.polarity, weight: ow.weight, trigger: govDeal[0], confidence: 0 });
  }
  // "Signs USD 100 million ECB facility" is borrowing, not capex.
  const loan = /\b(ECBs?|external commercial borrowings?|(loan|credit|term loan|revolving) facility|syndicated loan)\b/i.exec(head);
  if (loan && hits.some((h) => h.type === "expansion")) {
    drop("expansion");
    if (!hits.some((h) => h.type === "debt")) {
      const d = EVENTS.find((e) => e.type === "debt")!;
      hits.push({ type: "debt", label: d.label, polarity: d.polarity, weight: d.weight, trigger: loan[0], confidence: 0 });
    }
  }
  // "Receives customs duty order worth Rs 29 lakh": a tax demand, not business.
  const taxOrder = /\b(customs|GST|tax|excise|income[- ]tax)(\s+(duty|demand|drawback|appeal|assessment|recovery|penalty))*\s+orders?\b|\b(demand|assessment|show[- ]cause|penalty)\s+orders?\b/i.exec(head);
  if (taxOrder && hits.some((h) => h.type === "order-win")) {
    drop("order-win");
    if (!hits.some((h) => h.type === "enforcement")) {
      const e = EVENTS.find((d) => d.type === "enforcement")!;
      hits.push({ type: "enforcement", label: e.label, polarity: e.polarity, weight: e.weight, trigger: taxOrder[0], confidence: 0 });
    }
  }
  // "NTPC receives green clearance for Gadarwara project": a clearance, not an order.
  const clearance = /\b(receiv\w*|gets?|got|secur\w*|obtain\w*)\b[^.]{0,30}\b(environment(al)?|green|forest|wildlife|CRZ|statutory)?\s*(clearance|nod)\b/i.exec(head);
  if (clearance && hits.some((h) => h.type === "order-win") && !/\b(orders?|contracts?|LoA|letter of award)\b/i.test(head)) {
    drop("order-win");
    if (!hits.some((h) => h.type === "approval")) {
      const a = EVENTS.find((d) => d.type === "approval")!;
      hits.push({ type: "approval", label: a.label, polarity: a.polarity, weight: a.weight, trigger: clearance[0], confidence: 0 });
    }
  }
  // An EIR closes an FDA inspection: "EIR ... with 2 observations" is still the clearance.
  if (/\bEIR\b|establishment inspection report/i.test(head) && hits.some((h) => h.type === "enforcement")) drop("enforcement");
  // "UAE eyes $800 million deal for BrahMos missiles", "Army to get mine
  // buriers in Rs 767-cr deal": buying equipment is an order, not an acquisition.
  const arms = /\b(missiles?|BrahMos|jets?|fighter|aircraft|helicopters?|drones?|submarines?|frigates?|corvettes?|warships?|tanks?|howitzers?|artillery|radars?|rifles?|ammunition|mine buriers?|launchers?|fire control)\b/i;
  const maHit = hits.find((h) => h.type === "m&a");
  if (maHit && arms.test(head) && (MONEY_DEAL.test(maHit.trigger) || /\bdeal\b/i.test(maHit.trigger)) && !/\b(acqui\w+|merger|stake|takeover)\b/i.test(head)) {
    drop("m&a");
    if (!hits.some((h) => h.type === "order-win")) {
      const ow = EVENTS.find((d) => d.type === "order-win")!;
      hits.push({ type: "order-win", label: ow.label, polarity: ow.polarity, weight: ow.weight, trigger: maHit.trigger, confidence: 0 });
    }
  }
  // "Plant clears USFDA inspection with zero observations": a clean inspection.
  if (/\b(zero|no|nil) observations\b|\bclears?\b[^.]{0,30}\binspection\b/i.test(head) && hits.some((h) => h.type === "enforcement")) {
    drop("enforcement");
    if (!hits.some((h) => h.type === "approval")) {
      const a = EVENTS.find((d) => d.type === "approval")!;
      hits.push({ type: "approval", label: a.label, polarity: a.polarity, weight: a.weight, trigger: "clean inspection", confidence: 0 });
    }
  }
  // "HMM plans $3.14 billion in terminal acquisitions": buying, not building.
  if (/\bacquisitions?\b/i.test(head) && hits.some((h) => h.type === "expansion") && !hits.some((h) => h.type === "m&a")) {
    drop("expansion");
    const ma = EVENTS.find((d) => d.type === "m&a")!;
    hits.push({ type: "m&a", label: ma.label, polarity: ma.polarity, weight: ma.weight, trigger: "acquisitions", confidence: 0 });
  }
  // "Stock monitors buy points", "flash buy signals", "see more upside": chart and broker talk, not a deal.
  if (/\bbuy (points?|zones?|signals?|ratings?|calls?)\b|\bsee (more |further )?upside\b/i.test(head)) { drop("m&a"); drop("fundraise"); }
  // A data breach "ahead of IPO" is the breach.
  if (hits.some((h) => h.type === "legal") && /\bbreach\b|\bhack/i.test(head)) drop("fundraise");
  // "...: RBI Governor Sanjay Malhotra", "India accelerates maritime expansion",
  // "India's wind power push": the regulator or the country is the subject.
  if (/:\s*(RBI|Sebi|SEBI)\b(\s+[\w.]+){0,4}\s*$/.test(head) || /^\W*India\s+(accelerates|ramps up|steps up|boosts|pushes)\b/.test(head) || /^\W*India['’]s\s+[\w\s-]{0,30}\b(push|policy|mission|drive|strategy|target)\b/.test(head)) {
    for (const t of ["expansion", "fundraise", "m&a"] as const) drop(t);
    if (!hits.some((h) => h.type === "policy")) {
      const pol = EVENTS.find((d) => d.type === "policy")!;
      hits.push({ type: "policy", label: pol.label, polarity: pol.polarity, weight: pol.weight, trigger: "regulator or country", confidence: 0 });
    }
  }
  // "Elara raises its target on L&T": an analyst's price target is not a fundraise.
  if (/\brais\w*\s+(its\s+|the\s+)?(price\s+)?(target|estimates?|rating|forecast)/i.test(text)) drop("fundraise");
  // "Ford to halt production at $2 billion EV plant" is not capex.
  if (/\b(halt|shut|clos|suspend|idl)\w*\b[^.]{0,30}\b(production|plant|factory|operations)\b/i.test(head)) drop("expansion");
  // "Raises FY27 revenue guidance to ₹950 crore" is guidance, not a fundraise.
  if (/\b(guidance|outlook|forecast)\b/i.test(head)) drop("fundraise");
  // Forward-looking numbers are guidance, not results.
  const reportedNumbers = REPORTED_NUMBERS.test(head);
  if (hits.some((h) => h.type === "guidance") && !reportedNumbers && !/\b(results?|reported|posts?|posted|quarter)\b|\bQ[1-4]/i.test(head)) drop("earnings");
  // "Raises ₹1 crore in funding to expand ..." is the fundraise.
  if (hits.some((h) => h.type === "fundraise") && /\b(rais\w+|funding|fundrais\w*|secures?)\b[^.]{0,60}\b(to expand|(to|for) (support|fund|finance)\b[^.]{0,30}\bexpansion)\b/i.test(head)) drop("expansion");
  // "Plans ₹5,000 crore QIP to cut government stake": the QIP is the event.
  if (hits.some((h) => h.type === "fundraise") && /\b(QIP|preferential|rights issue|fundrais\w*|capital rais\w*)\b/i.test(head)) drop("stake-change");
  // Selling a few percent to meet public-shareholding norms is a stake sale,
  // not an acquisition.
  const pct = /\b(sell\w*|sale|offload\w*|divest\w*)\b[^.]{0,25}?(\d+(\.\d+)?)%\s*stake/i.exec(text);
  if (pct && Number(pct[2]) < 26 && hits.some((h) => h.type === "m&a")) {
    drop("m&a");
    if (!hits.some((h) => h.type === "stake-change")) {
      const sc = EVENTS.find((d) => d.type === "stake-change")!;
      hits.push({ type: "stake-change", label: sc.label, polarity: sc.polarity, weight: sc.weight, trigger: pct[0], confidence: 0 });
    }
  }
  // "To invest ₹1,000 crore in Tamil Nadu ... to boost EV business" is capex.
  if (hits.some((h) => h.type === "expansion")) {
    const inv = hits.find((h) => h.type === "m&a");
    if (inv && /^invest/i.test(inv.trigger) && /\b(MoU|pact|plant|facility|state|Nadu|Pradesh|Gujarat|Maharashtra|Karnataka)\b/i.test(text)) drop("m&a");
  }
  // "wins arbitration award" is a legal outcome, not an order.
  if (/\b(arbitra\w+|tribunal|court)\b/i.test(head)) {
    const i = hits.findIndex((h) => h.type === "order-win");
    if (i >= 0 && hits.some((h) => h.type === "legal")) hits.splice(i, 1);
  }
  // "Scraps the asset sale, cuts stake purchase" / "as deal revised": part of
  // the deal goes, the deal stays. That is a revised deal, not a dead one.
  const off = hits.findIndex((h) => h.type === "deal-off");
  if (off >= 0 && DEAL_REVISED.test(text)) {
    const ma = EVENTS.find((d) => d.type === "m&a")!;
    const trigger = hits[off].trigger;
    hits.splice(off, 1);
    const st = hits.findIndex((h) => h.type === "stake-change");
    if (st >= 0) hits.splice(st, 1);
    if (!hits.some((h) => h.type === "m&a"))
      hits.push({ type: "m&a", label: "Deal revised", polarity: "neutral", weight: ma.weight, trigger, confidence: 0 });
    else for (const h of hits) if (h.type === "m&a") { h.label = "Deal revised"; h.polarity = "neutral"; }
  }
  // A deal called off mentions the deal; it isn't one.
  if (hits.some((h) => h.type === "deal-off")) {
    for (const t of ["m&a", "stake-change"]) {
      const i = hits.findIndex((h) => h.type === t);
      if (i >= 0) hits.splice(i, 1);
    }
  }
  // A cancellation mentions the order; it isn't one.
  if (hits.some((h) => h.type === "order-cancel")) {
    const i = hits.findIndex((h) => h.type === "order-win");
    if (i >= 0) hits.splice(i, 1);
  }

  // An event named in the headline beats one buried in the body.
  for (const h of hits) {
    const inHead = EVENTS.find((e) => e.type === h.type)!.triggers.some((r) => r.test(head));
    h.confidence = Number(Math.min(1, h.weight * (inHead ? 1 : 0.7) + (hits.length === 1 ? 0.1 : 0)).toFixed(3));
  }

  return hits.sort((a, b) => b.confidence - a.confidence);
}

/**
 * Words that follow "from"/"by" but are not organisations. Without this the
 * extractor happily reports that L&T won an order "from July".
 */
const NOT_A_COUNTERPARTY =
  /^(January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Q[1-4]|FY\d*|The|This|That|Its|His|Her|Their|Rs|INR|USD|About|Around|Over|Nearly|Last|Next|Now|Today|Yesterday|Tomorrow|Year|Month|Week|Analysts?|Investors?|Shares?|Markets?)$/i;

const NOT_A_NAME_ADJECTIVE =
  /^(European|American|Asian|African|Australian|Japanese|Chinese|German|French|British|Korean|Middle[- ]Eastern|Gulf|Saudi|Emirati|Reputed|Reputable|Leading|Major|Prominent|Renowned|Global|Large|Private|Foreign|Domestic|Overseas|International|Marquee|Key|Top|Existing|New|Repeat|Prestigious|Fortune)$/i;

const PRODUCT_TAIL =
  /\b(batter(y|ies)|storage|pipes?|systems?|vehicles?|projects?|supply|supplies|construction|plants?|units?|works|equipment|services|solutions|tubes?|cables?|wagons?|coaches|trains?|turbines?|modules?|panels?|ships?|vessels?|missiles?|rockets?|radars?|engines?|parts|components|materials?|products?)$/i;

export function extractCounterparty(text: string, trigger: string): string | null {
  const at = text.indexOf(trigger);
  const window = at >= 0 ? text.slice(at, at + 220) : text.slice(0, 220);
  const m = COUNTERPARTY_RE.exec(window);
  if (!m) return null;
  let name = m[1].replace(/\s+/g, " ").trim().replace(/[.,;:]$/, "");
  // Drop a leading article ("the Ministry of Defence" -> "Ministry of Defence")
  // before the checks below, which test the first real word.
  name = name.replace(/^(the|a|an)\s+/i, "").trim();
  // Title-case headlines capitalise every word, so the capture runs on into
  // the next phrase ("NTPC For Solar Plant", "Coal India Worth Rs").
  name = name.replace(/\s+(For|By|With|From|In|At|To|On|Worth|Rs|Cr|Crore|Order|Orders|Contract|Contracts|Deal|After|Amid|As|Via)\b.*$/, "").trim();
  // Trim a trailing stop-word the greedy capture pulled in.
  name = name.replace(/\s+(the|a|an|of|and|&|to|for|in|on|at)$/i, "").trim();

  if (!name || NOT_A_COUNTERPARTY.test(name)) return null;
  // A counterparty starting with a month/date word is a date phrase.
  if (NOT_A_COUNTERPARTY.test(name.split(/\s+/)[0])) return null;
  if (/^\d/.test(name)) return null;
  // "from European telecom firm", "from Reputed railway-sector manufacturer":
  // an adjective describing an unnamed customer, not a name.
  if (NOT_A_NAME_ADJECTIVE.test(name)) return null;
  // "with LSAW Pipes" names the product, not who placed the order.
  if (/^with$/i.test(m[0].split(/\s+/)[0]) && PRODUCT_TAIL.test(name)) return null;

  return name.length >= 3 && name.length <= 60 ? name : null;
}
