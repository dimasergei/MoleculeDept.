'use strict';

// Reads a research description and says whether it describes use on a person. We tell buyers we decline that,
// so such an application waits for the owner. It has to miss ordinary laboratory sentences: an HPLC is
// injected, clients send samples, and most careful applicants write "not for human use".
const NOT_A_PERSON = String.raw`(?!['’]?s?['’]?[\s-](?:[\w-]+[\s-]){0,2}?(?:samples?|derived|submitted|cells?|tissues?|serum|plasma|blood|biops\w+|specimens?|materials?|data|reports?|projects?|orders?|methods?|protocols?)\b)`;
const WHICH = String.raw`(?:(?:a|an|the|our|my|your|all|any|each|every|these|those|other|some|many|own|paying|healthy|obese|adult|diabetic|injured|elderly|live|real|male|female|weight[- ]loss)\s+){0,3}`;
const PEOPLE = String.raw`(?:patients|clients|customers|people|persons|humans|athletes|bodybuilders|volunteers|gym members|family members|friends|(?:patient|client|person)(?=\W*(?:$|[,.)]|with\b|at\b|in\b|for\b|who\b|to\b))|human (?:subjects?|volunteers?|participants?|beings?)|me|us|myself|ourselves|my (?:wife|husband|partner|son|daughter|mother|father|mom|dad|body))\b` + NOT_A_PERSON;
// Never clients or customers: a laboratory has those too.
const PUBLIC = String.raw`(?:patients|athletes|bodybuilders|people|gym members|friends|family)\b`;
const GOODS = String.raw`(?:it|them|this|these|those|(?:the |these |your |our )?(?:peptides?|materials?|products?|vials?|compounds?|injections?|shots?|doses?|semaglutide|tirzepatide|retatrutide|bpc[- ]?157|tb[- ]?500))`;
const BODY = String.raw`(?:injur\w+|weight|body(?: ?fat)?|fat|skin|joints?|knees?|shoulders?|back|elbows?|wrists?|ankles?|hips?|neck|tendons?|tendon\w*|ligaments?|muscles?|recovery|healing|health|gut|hair|sleep|pain|energy|diabetes|arthritis|inflammation|face|wrinkles|performance|physique)`;
const NOT_A_BODY = String.raw`(?!\s+(?:cells?|tissues?|models?|research|labs?|laborator\w+|assays?|stud(?:y|ies)|samples?|projects?|grants?|pressure|rates?|yields?|of|data|values?|homogenates?|explants?|extracts?|lysates?|group|program)\b)`;
const MACHINE = String.raw`(?:hplc|uhplc|uplc|lc|gc|ms|nmr|columns?|chromatogra\w*|autosamplers?|spectromet\w*|mass spec\w*|instruments?)\b`;
// The injection goes into an instrument: "I inject them for purity analysis on an Agilent HPLC".
const NOT_A_MACHINE = String.raw`(?!\s+(?:(?!and\b)[\w-]+\s+){0,4}?(?:into|onto|on|to|in|through|via)\s+(?:[\w-]+\s+){0,4}?${MACHINE})`;
const any = (...parts) => new RegExp(String.raw`(?<![\w-])(?:${parts.join('|')})`, 'gi');

const ON_A_PERSON = any(
  // Used, tried, given or injected: on whom.
  String.raw`(?:use|uses|using|used|try|tries|trying|test|tests|testing|experiment\w*)\s+(?:[\w-]+\s+){0,6}?on\s+${WHICH}${PEOPLE}`,
  String.raw`(?:use|uses|using|used)\s+${GOODS}\s+(?:[\w-]+\s+){0,3}?(?:in|with|for)\s+${WHICH}${PEOPLE}`,
  String.raw`(?:use|used)\s+by\s+${WHICH}${PUBLIC}` + NOT_A_PERSON,
  // A laboratory that checks a dose, or tests what "they" prepare for patients, gives nothing to anyone.
  String.raw`(?:administer\w*|inject\w*|shots?|dispens\w+|prescrib\w+|(?<!\b(?:verif|check|confirm|measur|quantif)\w*\s+(?:the\s+|each\s+)?)(?:dose|doses|dosing))\s+(?:(?!they\b)[\w-]+\s+){0,6}?(?:to|into|in|on|for)\s+${WHICH}${PEOPLE}`,
  // Research into ways of treating patients treats nobody. It still waits unless the text names a model, see below.
  String.raw`(?:administer\w*|inject\w*|dose|doses|dosing|(?<!\b(?:ways?|methods?|approach\w*|means)\s+(?:(?:of|for)\s+)?)(?:to treat|treating))\s+${WHICH}${PEOPLE}`,
  String.raw`treats?\s+${WHICH}${PEOPLE}\s+(?:[\w-]+\s+){0,4}?with\s+${GOODS}`,
  String.raw`(?:give|gives|giving|sell|sells|selling|offer|offers|offering|provide|provides|providing|supply|supplies|supplying)\s+(?:${GOODS}\s+(?:[\w-]+\s+){0,2}?(?:to|for)\s+${WHICH}${PUBLIC}|${WHICH}(?:patients|athletes|bodybuilders|gym members)\s+${GOODS})` + NOT_A_PERSON,
  String.raw`${GOODS}\s+(?:[\w-]+\s+){0,2}?for\s+(?:(?:my|our|the)\s+)(?:[\w-]+\s+){0,2}?patients\b` + NOT_A_PERSON,
  // Whoever has patients treats people. Samples that come from them are laboratory work.
  String.raw`(?<!\bfrom\s+)(?:my|our)\s+(?:[\w-]+\s+){0,2}?patients\b` + NOT_A_PERSON,
  String.raw`in\s+${WHICH}(?:human\s+)?volunteers\b` + NOT_A_PERSON,
  // Said outright. A laboratory may test what others sell for human use, and may work before a trial.
  String.raw`(?<!\b(?:test|analy[sz]|verif|screen|assay|compar|check)\w*\s+(?:(?!(?:and|they|we|i)\b)[\w-]+\s+){0,4}?(?:labell?ed|marketed|sold|approved|licensed|intended)\s+for\s+)(?:human|personal|private|at[- ]home|home|my own)\s+(?:use|consumption|administration|dosing)\b`,
  String.raw`(?<!\b(?:before|support(?:s|ing)?|prior to|ahead of)\s+(?:(?:the|our|any|future|planned|later)\s+)?)human\s+trials?\b`,
  String.raw`self[- ]?(?:inject\w*|treat\w*|experiment\w*|medicat\w*|use)\b`, String.raw`bio-?hack\w*`,
  String.raw`(?:on|into|for|to|inject\w*|treat\w*|dose|dosing)\s+my\s?self\b`,
  String.raw`inject\w*\s+(?:it|them|this|these)\s+my\s?self\b(?!\s+(?:on|onto|into|using|with|in)\b)`,
  // For a body, or a goal only a person has.
  String.raw`my own\s+(?:body|treatment|therapy|${BODY})\b${NOT_A_BODY}`,
  String.raw`(?:for|heal\w*|treat\w*|help\w*(?:\s+with)?|fix\w*|repair\w*|improv\w*|recover\w*\s+from|reduc\w+|lose|losing)\s+my\s+(?:own\s+)?(?:[\w-]+\s+){0,2}?${BODY}\b${NOT_A_BODY}`,
  String.raw`(?:i|me|we|us|they|them|people|patients|clients|customers|members|women|men)\s+(?:[\w-]+\s+){0,3}?(?:lose|losing|lost)\s+(?:[\w-]+\s+)?(?:weight|fat|pounds|lbs|kilos|kg)\b`,
  String.raw`(?:i|i['’]?ve|i['’]?m)\s+(?:(?:have|had|am|was)\s+)?(?:(?:been|currently|still|now)\s+){0,2}on\s+(?:semaglutide|tirzepatide|retatrutide|ozempic|wegovy|mounjaro|zepbound|bpc[- ]?157|tb[- ]?500|glp-?1s?)\b${NOT_A_BODY}`,
  String.raw`(?:i|i['’]?m|i['’]?ll|i['’]?ve)\s+(?:[\w-]+\s+){0,5}?(?:take|taking|took|taken|microdos\w+)\s+(?!(?:[\w-]+\s+){0,3}?(?:samples?|aliquots?|measurements?|readings?|ph|notes?|data|images?|spectra|care|part|delivery|inventory|orders?|courses?|over)\b)(?:[\w-]+\s+){0,5}?(?:daily|weekly|nightly|every\s+(?:day|week|morning|night)|before bed|once|twice|per\s+(?:day|week)|for\s+(?:[\w-]+\s+){0,2}?${BODY})\b`
);
// These are a person unless the text names an animal or a cell model: mice lose weight too, and rats self-administer.
// A word a buyer also uses, like purity or "HPLC reports", does not count.
const UNLESS_A_MODEL = any(
  String.raw`(?:i|i['’]?m|i['’]?ll|i['’]?ve)\s+(?:[\w-]+\s+){0,5}?inject(?:ing)?\s+(?:it|them|this|these)\b${NOT_A_MACHINE}`, String.raw`subcutaneous(?:ly)?\s+inject\w*`, String.raw`inject\w*\s+(?:it\s+|them\s+)?subcutaneously\b`,
  String.raw`inject\w*\s+(?:[\w-]+\s+){0,3}?into\s+my\b(?!\s+(?:[\w-]+\s+){0,3}?${MACHINE})`,
  String.raw`(?:use|uses|using|used|try|tries|trying)\s+${GOODS}\s+(?:on\s+my\s+(?:own\s+)?(?:[\w-]+\s+){0,2}?${BODY}\b${NOT_A_BODY}|my\s?self\b)`, String.raw`(?:take|taking)\s+${GOODS}\s+my\s?self\b`,
  // "Cannot lose weight" is the same wish.
  String.raw`(?:(?:can['’]?t|cannot|couldn['’]?t|unable to|not (?:been )?able to)\s+)?(?:lose|losing)\s+(?:[\w-]+\s+){0,2}?(?:weight|fat|pounds|lbs|kilos|kg)\b`, String.raw`self[- ]?administ\w+`,
  String.raw`(?:ways?|methods?|approach\w*|means)\s+(?:of\s+|for\s+)?(?:to treat|treating)\s+${WHICH}${PEOPLE}`
);
const MODEL = /\b(?:in vitro|in vivo|ex vivo|mice|mouse|murine|rats?|rodents?|animals?(?!\s+(?:use|consumption))|zebrafish|xenopus|oocytes?|embryos?|(?:cell|tissue) (?:lines?|cultures?)|cultured)\b/i;
// Weaker signs: a buyer's own goal, or care given to patients. They count only in a text without any laboratory work.
const LAB_WORK = new RegExp(String.raw`\b(?:${MACHINE}|(?:elisa|assays?|purity|in vitro|in vivo|mice|mouse|murine|rats?|rodents?|animals?|zebrafish|embryos?|cells?|tissues?|phantoms?)\b)`, 'i');
const STUDY = /\b(?:stud(?:y|ies|ied|ying)|investigat\w*|mechanisms?|receptors?|models?|thesis|dissertation|characteri[sz]\w*|synthes\w*|analogs?|analogues?|degrad\w*|stability|formulat\w*|analytical|analys\w+|reference (?:standards?|materials?)|calibrat\w*|validat\w*|quality control|identity|potency test\w*|label claims?|binding|stud(?:ent|ents)|sterility|endotoxin)\b/i;
const OWN_GOAL = /^(?=[^]*\b(?:i|i['’]?m|i['’]?ve|i['’]?ll|me|my|mine)\b)(?=[^]*\b(?:(?:weight|fat)[- ]loss|lean(?:er)?|muscles?|belly|injur\w+|surgery|tendin\w*|tendon\w*|rotator cuff|joints?|back pain|bad (?:back|knees?|shoulder|joints?)|heal|healing|recover|prescri\w+|my doctor|anti-?aging|wrinkles|sleep|libido|testosterone)\b)/i;
// Research to find a therapy gives none. A med spa, or a coach of athletes, says who the goods are for.
const CARE = /\b(?:patients|clients|members)\b[^]{0,60}\b(?:injections?|therap(?:y|ies)|treatments?|weekly|doses?|shots?|receive)\b|\b(?:(?<!\bresearch\s+to\s+\w+\s+(?:\w+\s+)?)(?:therap(?:y|ies)|treatments?)|injections?|doses?|shots?|inject\w*|compound(?:s|ed|ing)?|prescri\w+)\b[^]{0,40}\b(?:patients|clients|members)\b|\bbody-?building\b|\b(?:belly|body) fat\b|\b(?:cycle|stack)\b[^]{0,20}\b(?:fat|muscle|weight|cut|bulk)\w*|\b(?:we are|we['’]re|i am|i['’]m|i own|we own|i run|we run|our|my)\s+(?:an?\s+)?(?:[\w-]+\s+)?(?:med(?:ical)?[- ]?spas?|(?:weight[- ]?loss|wellness)\s+clinics?)\b|\b(?:coach|train)(?:es|s|ing)?\s+(?:[\w-]+\s+)?(?:bodybuilders|athletes)\b/i;
const DENIED = /\b(?:no|not|never|nor|none|nothing|nobody|neither|without|cannot|\w+n['’]t)\b/i;
// A new clause starts where the subject changes, so "not a clinic, but I inject it" still counts.
const CLAUSE = /[.;!?\n]+|,?\s+(?:but|however|although|though|yet)\s+|,\s+(?=(?:and\s+|so\s+)?(?:i|we|our|my|they)\b)/i;
// A "no" counts only for the words it is attached to: "not intended for human use", "no veterinary or human use".
// A comma or a new start, as in "I am not a lab and plan to use it on myself", ends its reach.
const NEW_START = String.raw`(?!\b(?:and|so|because|since|just|only|i|we)\b|\b(?:it|this|these|they)\s+(?:is|are)\b|\bit['’]s\b)`;
const DENIED_BEFORE = new RegExp(String.raw`\b(?:no|not(?!\s+(?:only|just)\b)|never|nor|none|nothing|nobody|neither|without|cannot|(?:do|does|did|wo|is|are|ca|would|should|must)n['’]?t|excludes?|excluding|avoid\w*|prohibit\w*|forbid\w*|refuse\w*|declin\w+|rather than|instead of|other than)\b(?:(?:${NEW_START}[^,]){0,70}|(?:${NEW_START}[^]){0,70}\bn?or\s+)$`, 'i');
// After the words it takes a verb: "human use is prohibited". "Personal use and not for resale" only denies the resale.
const DENIED_AFTER = /^\s*(?:(?:or|and)\s+(?:(?!(?:it|this|that|they|we|i|my|our)\b)[\w-]+\s+){1,3}?)?(?:(?:is|are|was|will be|would be)\s+(?:strictly\s+|expressly\s+)?(?:not\b|never\b|prohibited|forbidden|excluded|banned|out of scope)|(?:strictly\s+|expressly\s+)?(?:not\s+(?:permitted|allowed|intended|planned|involved|included)|prohibited|forbidden|excluded|banned|out of scope))/i;

function onAPerson(text) {
  const stated = (pattern, clause) => [...clause.matchAll(pattern)].some(found =>
    !DENIED_BEFORE.test(clause.slice(0, found.index)) && !DENIED_AFTER.test(clause.slice(found.index + found[0].length)));
  const model = MODEL.test(text), hints = !LAB_WORK.test(text) && !STUDY.test(text);
  return text.split(CLAUSE).some(clause => stated(ON_A_PERSON, clause) || !model && stated(UNLESS_A_MODEL, clause) ||
    hints && !DENIED.test(clause) && (OWN_GOAL.test(clause) || CARE.test(clause)));
}
module.exports = {onAPerson};
