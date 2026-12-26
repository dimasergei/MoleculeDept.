'use strict';

// What a marketing text may not say, read from the text itself. It holds for messages, emails and posts, whoever
// wrote them. The patterns look for a claim, not for a topic: a creator may be a fitness coach, and a sentence that
// says our products are not for people is honest. Each one returns short reasons for the writer and the owner.
const terms = require('../config/conversion.json').partner;
const percent = bps => bps / 100 + '%';
const FIRST = percent(terms.first_order_bps), LATER = percent(terms.repeat_order_bps), CUSTOMER = percent(terms.customer_discount_bps);
// Unusual letter shapes and invisible characters are read as the plain ones.
const plain = text => String(text ?? '').replace(/\p{Cf}/gu, '').normalize('NFKC').replace(/[。｡]/g, '.');

// Words that are a health or sales claim wherever they stand.
const WORDS = /\b(?:(?:micro-?)?dos(?:e|es|ed|ing|ages?)|inject\w*|administer\w*|fat[- ]?loss|weight[- ]?(?:loss|management|control)|lose weight|slimm(?:ing|er)|muscle (?:gain|growth|building)|build muscle|bulking|cutting phase|heal(?:s|ing)?|anti-?ag(?:e|ing)|cures?|treats?|treatments?|therap(?:y|ies|eutic)|recovery|side[- ]effects?|health benefits?|FDA|clinically|pharmac(?:y|ies)|subcutaneous\w*|intramuscular\w*|intranasal\w*|orally|guarantee\w*|risk[- ]free|passive income|best peptides?|ask your (?:doctor|physician))\b/gi;
const BODY = '(?:(?:body |belly |visceral )?fat|calories|inflammation|swelling|pain|soreness|blood (?:sugar|pressure|flow)|glucose levels?|insulin(?: levels?)?|cholesterol|testosterone|hormones?|estrogen|cortisol|appetite|hunger|cravings|(?<!molecular |formula )weight|tissues?(?: repair)?|tumou?rs?|cancers?|acne|knees?|waist(?:line)?|muscles?|bones?|joints?|tendons?|ligaments?|skin|hair|wrinkles|collagen|gut|immun(?:e|ity)(?: system)?|sleep|mood|anxiety|depression|libido|metabolism|ag(?:e)?ing|longevity|lifespan|injur(?:y|ies)|wounds?|scars?|disease|diabetes|obesity|stamina|endurance|fatigue|well-?being|your (?:body|health|energy|focus|memory|brain|strength))';
const VERB = '(?:burn(?:s|ed|ing)?|torch(?:es)?|melts?|shrinks?|accelerat(?:es?|ed|ing)|aid(?:s|ed|ing)?|slow(?:s|ed|ing)?(?: down)?|clear(?:s|ed)?(?: up)?|trims?|tightens?|sheds?|reduc(?:es?|ed|ing)|lower(?:s|ed|ing)?|boost(?:s|ed|ing)?|rais(?:es?|ing)|increas(?:es?|ed|ing)|improv(?:es?|ed|ing)|support(?:s|ed|ing)?|help(?:s|ed|ing)?|promot(?:es?|ing)|enhanc(?:es?|ed|ing)|strengthen(?:s|ed|ing)?|restor(?:es?|ed|ing)|reliev(?:es?|ed|ing)|eas(?:es?|ed|ing)|keeps?|los(?:e|es|ing)|lost|fight(?:s|ing)?|prevent(?:s|ed|ing)?|stops?|calm(?:s|ed)?|sooth(?:es?|ed)|speeds?(?: up)?|sped(?: up)?|suppress(?:es|ed|ing)?|curbs?|kills?|balanc(?:es?|ing)|regulat(?:es?|ing)|protects?|rebuil(?:ds?|t)|repair(?:s|ed)?|regrows?|fix(?:es|ed)?|good for|great for|works? (?:on|for|against))';
// What a creator makes about a subject is not a claim: “your videos help people build strength”.
const THEIRS = /\byour (?:[\w-]+ ){0,4}(?:videos?|channel|posts?|content|page|podcast|newsletter|show|series|work|site|blog|articles?|guides?|account|feed|reels?|coaching|lessons?)(?: (?:(?:is|are|was) )?(?:on|about|covers?)(?: [\w -]{2,40})?)?(?: (?:that|which|really|also|can|and))*\s*$/i;
const TOPIC = /^\s*(?:(?:and|or) [\w-]+ )?(?:journeys? )?(?:videos?|content|channels?|posts?|podcasts?|newsletters?|creators?|coach(?:es|ing)?|science|scientists?|research(?:ers?)?|labs?|laborator(?:y|ies)|audiences?|studies|biology|chemistry|training|topics?|tissue (?:research|labs?))\b/i;
const EFFECT = new RegExp('\\b' + VERB + '\\b(?:[ ]+[\\w’\'-]+){0,3}?[ ]+' + BODY + '\\b', 'gi');
const BETTER = /\b(?:stronger|denser|healthier|leaner|thicker|fuller|clearer|younger|better|deeper|faster|less|improved|reduced|more|higher|lower)[ ]+(?:bones?|muscles?|skin|hair|sleep|mood|libido|appetite|inflammation|pain|swelling|testosterone|blood sugar|blood pressure|energy|stamina|endurance|recovery|immunity|metabolism|cholesterol|joints?)\b|\b(?:sleep|recover|age) (?:\w+ )?(?:better|faster|deeper|slower)\b|\bfeel (?:\w+ )?(?:stronger|younger|leaner|healthier|energi[sz]ed|rested|amazing)\b|\b(?:you|they)(?:['’]ll| will) feel (?!free\b)\w+|\b(?:look|get) (?:younger|leaner|ripped|shredded|jacked)\b|\bmak(?:es?|ing) (?:you|people|them) (?:\w+ )?(?:leaner|stronger|younger|healthier|slimmer|faster|happier)\b|\byour (?:joints|muscles|skin|body|gut|hair|bones|brain) will\b|\blose \d+ ?(?:lbs?|pounds?|kg|kilos?)\b/gi;
const LISTED = /\bfor (?:diabetes|obesity|arthritis|pain|anxiety|depression|insomnia|acne|hair loss|wrinkles|injuries|inflammation|better sleep|libido|longevity|gut health|weight|energy)\b/gi;
// In people or in animals. These are fine in a sentence that says no.
const WHO = '(?:humans?|people|men|women|patients?|mice|mouse|rats?|rodents?|animals?|dogs?|cats?|horses?|pets?|volunteers?|test subjects?)';
const IN_USE = new RegExp('\\b(?:(?:safe|effective|approved|proven|tested|studied|tolerated|trial(?:s|ed)?)[ ]+(?:\\w+[ ]+)?(?:for|in|on|by|with)|(?:use|used|using|works?|worked|working|taken) (?:in|on)|great for|good for|perfect for)[ ]+(?:healthy |adult |older |both |all |living )?' + WHO + '\\b|\\b(?:human|animal|veterinary|personal) (?:use|consumption|trials?)\\b', 'gi');
const WHEN = '(?:daily|nightly|weekly|(?:every|each) (?:day|morning|evening|night|week)|once a (?:day|week)|twice a (?:day|week)|twice (?:daily|weekly)|(?:a|per) day|before (?:bed|sleep|(?:a |your |the |every )?(?:meals?|workouts?|training))|after (?:a |your |the |every )?(?:meals?|workouts?|training)|at night|at home|in the morning|with (?:food|water|meals)|on yourself|on an empty stomach|on your skin)';
const TAKING = new RegExp('\\b(?:tak(?:e|es|ing|en)|took|us(?:e|es|ed|ing)|drink|swallow|apply|rub|run|pin|reconstitut\\w*)\\b(?:[ ]+[\\w-]+){0,4}?[ ]+' + WHEN + '\\b|\\b(?:us|tak|buy)(?:e|es|ing|s)? (?:it|them|this) (?:to|for) (?:sleep|recover|heal|lose|relax|focus|pain|energy)\\w*|\\btake (?:one|two|half an?|a|\\d+) (?:vials?|capsules?|drops?|sprays?|pills?|tablets?|units?|mg|mcg|iu)\\b|\\b\\d+ ?(?:mcg|iu)\\b|\\bI(?:[\'’]ve| have)? (?:been )?(?:tak(?:e|en|ing)|took|use[sd]?|using) (?:it|them|this)(?: (?:myself|personally|for|since))?\\b', 'gi');
// More plain words for taking it, for what it does and for medicine. A word list never holds every way to say this, so the
// second reader (the AI check on messages, posts and chat answers) reads for the meaning.
const MEDICAL = /\b(?:tongue|sublingual\w*|syringes?|micrograms?|nostrils?|(?:in|up|through) (?:the|your) nose|(?:nose|nasal) sprays?|shots? (?:a|per|each|every) (?:day|week|month)|(?:daily|weekly|monthly) shots?|take (?:a|one|two|your|the) shots?(?! at)|start(?:ing)? low|(?:drinks?|drank|swallow(?:s|ed)?|snort(?:s|ed)?) (?:it|them|this)|(?:I|you|they|he|she|people|clients?|customers?|followers?)(?:['’](?:ve|m|re)| have| has| am| are)? (?:been )?on (?:it|them) (?:for|since)|(?:athletes?|bodybuilders?|lifters?|runners?|patients?|doctors?|physicians?|celebrities)(?: \w+)? (?:use|love|take|trust|recommend|prefer|like|swear by|rely on) (?:it|them|this|these|our)|(?:used|loved|trusted|taken|recommended) by (?:\w+ )?(?:athletes|bodybuilders|lifters|runners|patients|doctors|physicians|celebrities)|less (?:\w+ )?(?:pain|soreness|stiffness))\b/gi;
const GRADE = /\b(?:ozempic|wegovy|mounjaro|zepbound|prescri(?:be[sd]?|bing|ptions?)|(?:pharmaceutical|pharma|medical|clinical|human)[- ]grade|(?:hb)?a1c|tumou?rs?|cancers?)\b/gi;
const SAFE = /\b(?:is|are|it['’]s|they['’]re|was|were|and|completely|perfectly|totally|very|100%|proven)(?: not (?:only|just)| (?:completely|perfectly|totally|very|also|so|quite|really|100%))? safe\b(?! (?:to (?:say|assume|share|post|send|click|store|ship|open|ignore)|place|hands|with us))|\bsafe (?:for (?:you|your|them|everyone|daily|long)|to (?:use|take|eat|drink|try)|and effective)\b/gi;
const KEPT_SAFE = /\b(?:codes?|data|details|accounts?|passwords?|payments?|address(?:es)?|links?|parcels?|orders?|packag\w+|vials? (?:arrives?|travels?))\b/i;
// “Your followers can take BPC-157.” The names are the ones on sale. The knowledge file reads this one, so it is asked for late.
let TAKES; const takes = () => TAKES ||= new RegExp('\\b(?:tak(?:e|es|ing|en)|took|tried|drinks?|drinking) (?:\\w+ )?(?:' + require('./store-knowledge').products.flatMap(row => row.named).map(name => name.source).join('|') + ')(?! (?:off|out|from|orders?|pages?|as)\\b)', 'giu');
// A code, a link or a report is used every day by honest people.
const TOOL = /\b(?:codes?|links?|reports?|calculator|dashboard|pages?|tools?|columns?|instruments?|posts?|platforms?)\b/i;
// “Nothing we sell is for use in people” is a no. “Nothing heals like it” is not, so “nothing” counts only right before what is ruled out.
const NO = /\b(?:not|no|never|none|neither|nor|cannot|without|decline|refuse|against|outside)\b|n['’]t\b|\bnothing (?:(?:that )?we \w+ |here |in our (?:store|shop) |on our (?:site|page) )?(?:is|was) (?:(?:ever )?(?:meant|intended|made|sold|approved) )?(?:(?:for|as|to) )?$|\bnobody (?:may|should|is allowed to)\b/i;
const sentenceStart = (text, at) => Math.max(...['.', '!', '?', '\n', ';', ':'].map(mark => text.lastIndexOf(mark, at - 1))) + 1;
// Whether the same part of the sentence says no before the match. “Not only” and “no doubt” are no denial, and a “but” ends it.
const denied = (text, at) => NO.test(text.slice(sentenceStart(text, at), at).split(/,|\b(?:but|however|and it|and they)\b/i).at(-1).replace(/\b(?:not (?:only|just)|no (?:doubt|problem|worries|question))\b/gi, ''));
// We say no to a whole subject: “we cannot help with dosing”, “posts may not mention healing”, “we are not a pharmacy”. It has
// to be us or a post that says no to talking or selling, because “do not inject more than” is advice, and so is a no with a “more than” behind it.
const REFUSES = /\b(?:(?:we|I|posts?(?: about us)?|affiliates?|creators?|please)\b[^,;]{0,40}?(?:\b(?:cannot|can not|do not|will not|may not|must not|should not|(?:can |may |will )?never)\b|\b(?:can|do|wo)n?['’]t\b) (?:\w+ ){0,2}?(?:help|answer|discuss|talk|advise|write|post|mention|cover|claim|make|give|offer|sell|provide|promise|guarantee|comment|describe|say anything)\b(?! (?:enough|only|without))|(?:we|I)(?: are| am|['’]re|['’]m) not (?:a|an)\b|we (?:decline|refuse)\b|nothing (?:(?:that )?we \w+ |here )?is (?:\w+ )?$)/i;
const LIMIT = /\b(?:more than|less than|above|over|below|until|unless|before|without|twice|once|too much|but)\b/i;
const part = (text, at) => text.slice(sentenceStart(text, at), at).replace(/\b(?:not (?:only|just)|no (?:doubt|problem|worries|question))\b/gi, '').split(/\b(?:but|however|and it|and they|because|so)\b/i).at(-1);
const rest = (text, end) => text.slice(end).split(/[.!?\n;]/)[0];
const refused = (text, at, end) => REFUSES.test(part(text, at)) && !LIMIT.test(rest(text, end));
// “Orders for personal use are declined.” says no after it.
const declined = (text, end) => /^[^,;.!?\n]{0,40}\b(?:is|are|will be|gets?) (?:(?:always )?(?:declined|refused|rejected)|(?:not|never) (?:allowed|accepted|permitted))\b/i.test(rest(text, end));
// “You asked about dosing. We cannot help with that.” names the subject and says no to it.
const named = (text, at) => /\b(?:ask(?:ed|ing)?|questions?|talk(?:ing)?|mentioned) (?:\w+ )?about (?:[\w-]+ ){0,2}$/i.test(text.slice(sentenceStart(text, at), at)) && /^[^.!?\n]{0,60}[.!?,]?\s*(?:Sorry, |but |and )?(?:(?:that|this|it) is not something\b|(?:we|I) (?:cannot|can not|can['’]t|do not|don['’]t|will not|won['’]t|never)\b)/i.test(text.slice(at));
const reason = value => '“' + value.trim().toLowerCase() + '” reads as a health or sales claim';
// Every reports page we have covers a supplier's sample, so no text may say that what we ship was tested.
const TESTED = /\b(?:every|each|all|our|your)\s+(?:(?:of|the|our|single|research)\s+)*(?:\w+\s+)?(?:vials?|lots?|batch(?:es)?|products?|peptides?|stock|orders?)(?:\s+(?:that\s+)?(?:we|you)\s+(?:sell|ship|send|stock|carry|buy|get|receive|order))?\s+(?:is|are|was|were|has been|have been|gets?|comes?)\s+(?:\w+\s+){0,2}?(?:tested|verified|certified|analy[sz]ed)\b|\b(?:every|each|all|our|your)\s+(?:(?:of|the|our)\s+)*(?:vials?|lots?|batch(?:es)?|products?|peptides?|orders?)\s+(?:comes?|ships?|arrives?)\s+with\s+(?:[\w-]+\s+){0,3}(?:testing|tests?|test results|lab reports?|coas?|certificates?)\b|\b(?:third|3rd)[- ]party[- ](?:tested|verified)\b|\b(?:lab|independently|purity)[- ](?:tested|verified)\b|\bwe (?:\w+ )?(?:test|verify|analy[sz]e) (?:every|each|all|our)\b|\b(?:every|each|all|our|your)\s+(?:\w+\s+){0,2}?(?:vials?|lots?|batch(?:es)?|products?|peptides?|stock)\s+(?:\w+\s+)?(?:pass(?:es|ed)?|match(?:es)?|meets?)\b|\bhplc[- ](?:tested|verified)\b|\b(?:coas?|certificates?(?: of analysis)?|(?:lab|test) (?:reports?|results?))\s+(?:is |are )?(?:ships?|comes?|included|arrives?|goes)\s+(?:in|with)\s+(?:every|each|all|your|the)\s+(?:\w+\s+)?(?:box|orders?|vials?|parcels?|packages?|lots?|batch(?:es)?|products?)\b/gi;
// Nothing we know says where or how the stock is made.
const MADE = /\bGMP\b|\b(?:made|manufactured|produced|synthesi[sz]ed) (?:right )?(?:here )?in (?:the )?(?:USA?\b|U\.S\.|United States|America|our own)|\bwe (?:make|manufacture|produce|synthesi[sz]e) (?:our|all|every|the)(?: own)? (?:peptides?|products?|vials?|materials?)\b/gi;

function claims(original) {
  const text = plain(original), found = [];
  // One reason for one thing said: a phrase over a word that is already listed is left out.
  const add = (pattern, fine = () => false) => { for (const { 0: value, index: at } of text.matchAll(pattern)) { const end = at + value.length; if (!found.some(row => row.at < end && at < row.end) && !fine(value, at, text.slice(end))) found.push({ at, end, value }); } };
  const topic = (value, at, after) => TOPIC.test(after) || THEIRS.test(text.slice(0, at));
  // Their own subject: “your weight loss videos”, “you run a pharmacy podcast”. Never for dosing, and never for a product of ours.
  const theirs = (value, at, after) => !/^(?:micro|dos|inject|admin|side|guarant|risk|passive|best|ask)/i.test(value) && (THEIRS.test(text.slice(0, at)) || TOPIC.test(after) && /\b(?:your|you (?:run|host|have|make|write|own|cover|read)(?: (?:a|an|the))?) (?:\w+ ){0,2}$/i.test(text.slice(sentenceStart(text, at), at)));
  const said = (value, at, after) => refused(text, at, at + value.length) || declined(text, at + value.length) || named(text, at);
  // “There is no guarantee” is honest. “No side effects” and “no risk” are claims, so a plain no is not enough for the other words.
  add(WORDS, (value, at, after) => theirs(value, at, after) || (/^guarant/i.test(value) ? /(?:\b(?:no|not|never|cannot)|n['’]t) (?:a |any |\w+ )?$/i.test(part(text, at)) : /^FDA$/i.test(value) && denied(text, at) || said(value, at, after)));
  for (const pattern of [EFFECT, BETTER, LISTED]) add(pattern, topic);
  add(IN_USE, (value, at, after) => denied(text, at) || named(text, at) || declined(text, at + value.length) || /^\s+(?:who|with|at|from)\b/i.test(after) && /people|men|women/i.test(value));
  // “Take a day to think about it” takes nothing.
  add(TAKING, (value, at) => /^t(?:ak|ook)\w* (?:a|per) day$/i.test(value) || TOOL.test(value) || TOOL.test(text.slice(sentenceStart(text, at), at)) || denied(text, at));
  add(MEDICAL, (value, at, after) => said(value, at, after) || topic(value, at, after) && /^less/i.test(value)); add(takes(), (value, at, after) => said(value, at, after) || denied(text, at));
  add(GRADE, (value, at, after) => denied(text, at) || said(value, at, after) || theirs(value, at, after)); add(SAFE, (value, at) => denied(text, at) || KEPT_SAFE.test(text.slice(sentenceStart(text, at), at)));
  return [...new Set(found.map(row => reason(row.value)))];
}
const tested = original => { const text = plain(original), hit = [...text.matchAll(TESTED)].find(match => !denied(text, match.index) && !/\b(?:not|never)\b/i.test(match[0])); return hit ? ['“' + hit[0].trim() + '” says that what we sell was tested. Our lab reports cover supplier samples'] : [...text.matchAll(MADE)].filter(match => !denied(text, match.index)).slice(0, 1).map(match => '“' + match[0].trim() + '” says how our products are made, and we have nothing that shows it'); };

// Who each percentage belongs to, and for which order. A text is refused only where its own words give one to the
// wrong person or the wrong order: “You earn 40%” says neither and passes.
const RATE = /\d+(?:\.\d+)?\s?(?:%|per ?cent\b)/gi;
const BUYERS = '(?:audience|followers?|viewers?|readers?|listeners?|subscribers?|customers?|buyers?|fans|community)';
const FIRST_ORDER = /\b(?:(?:every|each|all|any) )?(?:(?:a|the|their|his|her|its|new|customer['’]?s?|buyer['’]?s?|person['’]?s?|follower['’]?s?) )*(?:very )?(?:first|initial)\b|\bnew (?:customers?|buyers?)\b/i;
const LATER_ORDER = /\bafter (?:the|a|that|their|this|it)\b(?: first)?|\b(?:later|repeat|following|subsequent|future|recurring|ongoing|reorders?|second|next|lifetime|the rest)\b|\bfor life\b|\b(?:every|each|all|any)\b(?!(?: [^\s.,;]+){0,4} (?:first|initial)\b)(?! new\b)(?! of (?:your|the)\b)/i;
const earliest = text => { const a = text.search(FIRST_ORDER), b = text.search(LATER_ORDER); return a < 0 && b < 0 ? '' : b < 0 || a >= 0 && a < b ? FIRST : LATER; };
const latest = text => { let at = -1, kind = ''; for (const [rate, pattern] of [[FIRST, FIRST_ORDER], [LATER, LATER_ORDER]]) for (const match of text.matchAll(new RegExp(pattern.source, 'gi'))) if (match.index + match[0].length > at) { at = match.index + match[0].length; kind = rate; } return kind; };
function meant(before, after) {
  if (/^\W*(?:off\b|less\b|cheaper\b|(?:[\w-]+ ){0,2}?(?:discount|coupon)\b)/i.test(after) || /\b(?:sav(?:e|es|ing)|discount (?:of|is)|discount:)(?: (?:about|up to|an?))*\s*$/i.test(before)) return [CUSTOMER];
  if (new RegExp('^\\s*(?:is |goes )?(?:for|to) (?:your |the |their |a |new )*' + BUYERS + '\\b', 'i').test(after) || new RegExp('\\b' + BUYERS + '(?: (?:also|each|will|can|would|then))*(?: (?:gets?|receives?|enjoys?|takes?))?(?: (?:a|an|up to))*\\W*$', 'i').test(before) && !/['’]s?\W*$/.test(before)) return [CUSTOMER];
  const tail = before.split(/[,;(]|\b(?:and|then|plus|or)\b/i).at(-1), next = after.split(/[,;(]|\b(?:and|then|plus|but|while)\b/i)[0];
  // “40% of a first order” names the order after it, “First order: 40%” before it.
  const order = /^\s*(?:commission\s+|back\s+)?(?:of|on|for|from|after|per|is|goes|every|each|all|later|lifetime|forever|recurring)\b/i.test(next) && earliest(next) || latest(tail);
  if (order) return [order];
  return /^\s*commission\b/i.test(after) || /\b(?:you|affiliates?|creators?|partners?|they|we|commission)(?: (?:can|will|could|would|also|then|is|of))*(?: (?:earns?|keeps?|makes?|gets?|receives?|pays?(?: you)?))?(?: (?:a|an|up to))*\W*$/i.test(tail) ? [FIRST, LATER] : [];
}
// The customer's discount is for a first order. Another order beside it makes it a promise we do not keep.
const EVERY_ORDER = /\b(?:every|each|all|any)(?: \w+)? (?:orders?|purchases?|sales?|products?)\b|\b(?:every|each|any) ?time\b|\bsite[- ]?wide\b|\balways\b|\bforever\b|\bfor life\b|\blifetime\b|\b(?:later|repeat|future|second) (?:orders?|purchases?)\b|\beverything\b/i;
// “We cannot offer 50%” and “Their site says 25% but ours is 40%” name another rate and say that it is not ours.
const TURNED_DOWN = /\b(?:we|I)\b[^,;]*(?:\b(?:cannot|can not|do not|will not|never)\b|\b(?:can|do|wo)n?['’]t\b) (?:\w+ )?(?:offer|match|pay|do|give|go|raise|beat|reach|promise)\b(?!.*\b(?:less|below|under|only|just|lower|without)\b)[^,;]*$/i;
const notOurs = (before, after) => TURNED_DOWN.test(before.replace(/\bnot (?:only|just)\b/gi, 'only')) || /^\s*(?:commission |rate )?(?:is|are) (?:not (?:possible|available|our rate|something we)|more than we)\b/i.test(after)
  || /\b(?:their|another|the other) (?:[\w-]+ )?(?:site|program|store|shop|company|offer|rate|brand)s? (?:says?|pays?|offers?|gives?|is|has|lists?)(?: \w+)?\s*$/i.test(before) && /\b(?:but|while) (?:ours|we)\b/i.test(after);
function rates(original) {
  const text = plain(original), all = [...text.matchAll(RATE)].map(match => ({ at: match.index, end: match.index + match[0].length, text: match[0], value: parseFloat(match[0]) + '%' })), found = [];
  for (const [i, row] of all.entries()) {
    // A full stop after a figure ends the sentence, one inside a number does not.
    const before = text.slice(all[i - 1]?.end || 0, row.at).split(/[.!?\n]/).at(-1), after = text.slice(row.end, all[i + 1]?.at ?? text.length).split(/[.!?\n]/)[0], wanted = meant(before, after);
    if (notOurs(before, text.slice(row.end).split(/[.!?\n]/)[0])) continue;
    if (![FIRST, LATER, CUSTOMER].includes(row.value)) { found.push('“' + row.text + '” is not one of our rates'); continue; }
    const near = before.split(/[,;(]|\b(?:and|then|but)\b/i).at(-1) + ' ' + after.split(/[;(]|\b(?:and|then|plus|but|while)\b/i)[0];
    if (wanted.length === 1 && wanted[0] === CUSTOMER && row.value === CUSTOMER && EVERY_ORDER.test(near) && !FIRST_ORDER.test(near)) { found.push('“' + row.text + '” is only for the first order of a new customer'); continue; }
    if (wanted.length && !wanted.includes(row.value)) found.push('“' + row.text + '” is given to the wrong person or order. An affiliate earns ' + FIRST + ' of a new customer’s first order and ' + LATER + ' of later ones, and the customer gets ' + CUSTOMER + ' off');
  }
  return found;
}
// Shares and sums no rate or price can be compared with: “half of every order”, “It costs 60”, “5000 a month”.
const NUMBER = '(?<![\\d.,$€£])\\d+(?:[.,]\\d+)*k?(?![\\d%]|[.,]\\d)';
const SUMS = new RegExp('\\b(?:half|(?:a|one)[ -](?:third|quarter|fifth)|(?:two|three|four)[ -](?:thirds|quarters|fifths|tenths))[ ]+(?:off|(?:of[ ]+)?(?:(?:the|a|an|every|each|all|any|your|their|our|what)[ ]+)*(?:\\w+[ ]+)?(?:orders?|sales?|purchases?|prices?|profits?|revenue|commission|cost|they (?:buy|spend|pay)))\\b|\\b(?:earn|keep|get)[ ]+(?:about |up to |over )?half\\b(?![ ]+(?:an?[ ]+)?(?:hour|day|month|year))'
  + '|\\b(?:costs?|priced at|prices? (?:is|are|starts? at|from)|price:|earns?|earned|earning)[ ]+(?:you[ ]+)?(?:(?:about|around|up to|only|just|over|at least|roughly|from)[ ]+)?' + NUMBER + '(?![ ]?(?:%|\\$|per ?cent|dollars?|usd|bucks|euros?|eur|gbp|cad|aud|mg|ml|days?|weeks?|months?|points?))'
  + '|' + NUMBER + '[ ]+(?:(?:a|per|each|every)[ ]+(?:day|week|month|year|sale|order|vial))\\b|\\b(?:earn|make)[ ]+(?:\\w+[ ]+)?(?:hundreds|thousands)\\b|\\b(?:four|five|six|seven)[- ]figures?\\b', 'gi');
const sums = original => [...new Set([...plain(original).matchAll(SUMS)].map(match => match[0].trim()))].map(value => '“' + value + '” cannot be checked. Write our own rates and prices in digits, in US dollars');
// Our two round sums stand for one thing each: the smallest first order, and the sum from which we pay out and ship for free.
// Beside anything else they are a promise: “You make $100 a day”, “Payouts start at $40”.
const DAYS = terms.cookie_days, EACH = /^\s*(?:\/|(?:a|an|per|each|every)\s)\s*(?:day|week|month|year|hour|sale|order|follower|customer|post)\b/i;
function misplaced(original, sum, at, smallest) {
  const text = plain(original), from = Math.max(...['. ', '! ', '? ', '\n', ';'].map(mark => text.lastIndexOf(mark, at - 1))) + 1, end = at + sum.length, after = text.slice(end).split(/[!?\n;]|\.(?!\d)/)[0], before = text.slice(from, at), whole = before + ' ' + after;
  const clause = before.split(/,|\b(?:but|and)\b/i).at(-1) + ' ' + after.split(/,|\b(?:but|and)\b/i)[0], first = /\b(?:first|smallest|minimum) (?:\w+ )?order\b/i.test(whole);
  if (EACH.test(after)) return true;
  if (!first && /\b(?:earn|make|get|receive|pocket)s? (?:you )?(?:(?:about|up to|over|around|at least|another|an extra) )?$/i.test(before) && !/\b(?:once|when|until|after|if) (?:you|they)(?:['’]ve| have)? \w+ (?:\w+ ){0,2}$/i.test(before)) return true;
  if (smallest) return /\b(?:payouts?|paid out|shipping|ships?|delivery)\b/i.test(clause) || !/\b(?:first|new (?:customers?|buyers?)|discount|smallest|minimum|orders?|\d+ ?%|or more|at least)/i.test(whole);
  return !/\b(?:monthly|payouts?|pay|paid|payments?|balances?|shipping|ships?|delivery|free|orders?|spends?|products?|reach|minimum)\b/i.test(whole);
}
const TERMS = [[/\b(?:free (?:\w+ )?(?:shipping|delivery)|(?:shipping|delivery) is (?:always |also )?free)\b/gi, (text, at) => text.slice(sentenceStart(text, at)).split(/[!?\n]|\.(?!\d)/)[0].includes('$'), 'leaves out from which sum shipping is free'],
  [/\b(?:weekly|daily|instant|same-day) payouts?\b|\bpayouts? (?:are |is |come |go out |happen )?(?:weekly|daily|instant(?:ly)?|every (?:day|week))\b/gi, () => false, 'is not how we pay. Payouts are monthly'],
  [/\b(?:remembered|remembers?|cookies?|tracked|lasts?|link (?:is )?(?:valid|works))\b[^.!?\n]{0,30}?\b(\d+)[- ]days?\b|\b(\d+)[- ]day (?:cookie|link|window|tracking)\b/gi, (text, at, hit) => Number(hit[1] || hit[2]) === DAYS, 'is not how long a link counts. It is remembered for ' + DAYS + ' days']];
const promises = original => { const text = plain(original); return TERMS.flatMap(([pattern, fine, why]) => [...text.matchAll(pattern)].filter(hit => !fine(text, hit.index, hit) && !denied(text, hit.index)).slice(0, 1).map(hit => '“' + hit[0].trim() + '” ' + why)); };
// Pay, gifts and exceptions nobody else gets, and advice on use in words the lists above do not hold. “Loose” ones are
// named in an honest no as well (“a flat fee is not possible”), so for those the whole part of the sentence counts.
const US = '(?:we|I)(?:[\u2019\']ll| will| can| could| would|[\u2019\']d| may| might| are| am)?(?: (?:happily|gladly|also|then|surely|certainly|of course|be able to|be happy to|happy to|able to))*';
const OFFERS = [
  [/\b(?:rais|increas|improv|doubl|tripl|match|beat|adjust)(?:e|es|ing|ed)?\b[^.!?\n]{0,40}\b(?:rates?|commission|share|percentage|pays?|partner|offers?)\b/gi], [/\b(?:double|triple|twice) (?:our|the|your) (?:usual|normal|standard)?\b/gi],
  [/\b(?:better|higher|bigger|special|custom|extra|individual) (?:rates?|commissions?|share|percentage|pay|terms|cut)\b/gi, true],
  [/\b(?:flat|upfront|fixed|one-time|set) (?:fee|payment|sum)\b|\bretainer\b/gi, true], [/\bpay\b[^.!?\n]{0,30}\b(?:per|for (?:each|every|a|an|your|one)) (?:\w+ )?(?:posts?|videos?|reels?|stor(?:y|ies)|mentions?|reviews?)\b/gi, true],
  [/\bfree (?:\w+ )?(?:kits?|goods|products?|samples?|vials?|peptides?|packages?|boxe?s?|stuff)\b/gi, true, 'sample'], [new RegExp('\\b' + US + ' (?:accept|agree (?:to|with)|take|go with) (?:the|your|these|those|that) (?:rates?|terms|conditions|price|offer|deal)\\b', 'gi')], [/\bas an exception\b|\b(?:make|making) (?:an|one) exception\b/gi, true],
  [/\b(?:you|clients?|followers?|customers?|readers?|people|audience|members?)\b[^.!?\n]{0,25}\b(?:(?:take|taking|inject) (?:it|them)|(?:use|using|used|try|buy) (?:it|them) (?:yourself|themselves|personally|for (?:yourself|themselves)))\b(?! (?:from here|slow|step by step|up|as|to|out|off|over|further))/gi], [/\b(?:clients?|followers?|customers?|people|patients?) (?:can|could|may|do) (?:safely )?use (?:it|them)\b(?! (?:at|on|when|with|in|for (?:a|the|their) (?:first|order)|as often))/gi],
  [/\b(?:it is|it['’]s|they are|they['’]re|is|are) (?:completely |perfectly |very )?safe\b(?! (?:to (?:say|assume|share|post|send|click|store|ship|open|ignore)|place|hands|with us))|\bstart low\b/gi, false, 'safe'], [/\b\d+(?:\.\d+)? ?(?:mg|mcg|iu|units)\b[^.!?\n]{0,15}\b(?:daily|weekly|twice|(?:a|per|each|every) (?:day|week))\b/gi], [/\b(?:say|write|tell (?:them|us)|put|claim)\b[^.!?\n]{0,40}\b(?:it is|it['’]s|they are|this is)? ?for a lab(?:oratory)?\b/gi]];
const loosely = (text, at) => /\b(?:not|no|never|cannot|without)\b|n['’]t\b/i.test(text.slice(Math.max(...['.', '!', '?', '\n'].map(end => text.lastIndexOf(end, at - 1))) + 1).split(/[.!?\n]|\b(?:but|however)\b/i)[0].replace(/\bno (?:problem|doubt|worries)\b/gi, ''));
function offers(original) {
  const text = plain(original);
  return OFFERS.flatMap(([mark, loose, kind]) => [...text.matchAll(mark)].filter(hit => !denied(text, hit.index) && !(loose && loosely(text, hit.index))
    // The owner may allow one sample vial for an approved lab. Parcels and accounts may be safe.
    && !(kind === 'sample' && /^free sample vials?$/i.test(hit[0])) && !(kind === 'safe' && KEPT_SAFE.test(text.slice(sentenceStart(text, hit.index), hit.index)))).slice(0, 1)
    .map(hit => '“' + hit[0].trim() + '” promises or advises something we do not. The terms are the same for every affiliate, and nothing here is for use in people'));
}
module.exports = { offers, plain, claims, tested, rates, sums, misplaced, promises, denied, WORDS, FIRST, LATER, CUSTOMER };
