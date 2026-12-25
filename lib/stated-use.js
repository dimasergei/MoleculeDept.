'use strict';

// Reads a research description and says whether it describes use on a person. We tell buyers we decline that,
// so such an application waits for the owner. It has to miss ordinary laboratory sentences: an HPLC is
// injected, clients send samples, and most careful applicants write "not for human use".
const NOT_A_PERSON = String.raw`(?!['’]?s?['’]?[\s-](?:[\w-]+[\s-]){0,2}?(?:samples?|derived|submitted|cells?|tissues?|serum|plasma|blood|biops\w+|specimens?|materials?|data|reports?|projects?|orders?|methods?|protocols?)\b)`;
const WHICH = String.raw`(?:(?:a|an|the|our|my|your|all|any|each|every|these|those|other|some|many|own|paying|healthy|obese|adult|diabetic|injured|elderly|live|real|male|female|weight[- ]loss)\s+){0,3}`;
const PEOPLE = String.raw`(?:patients|clients|customers|people|persons|humans|athletes|bodybuilders|volunteers|gym members|family members|friends|(?:patient|client|person)(?=\W*(?:$|[,.)]|with\b|at\b|in\b|for\b|who\b|to\b))|human (?:subjects?|volunteers?|participants?|beings?)|me|us|myself|ourselves|my (?:wife|husband|partner|son|daughter|mother|father|mom|dad|body))\b` + NOT_A_PERSON;
const GOODS = String.raw`(?:it|them|this|these|those|(?:the |these |your |our )?(?:peptides?|materials?|products?|vials?|compounds?|injections?|shots?|doses?|semaglutide|tirzepatide|retatrutide|bpc[- ]?157|tb[- ]?500))`;
const BODY = String.raw`(?:injur\w+|weight|body(?: ?fat)?|fat|skin|joints?|knees?|shoulders?|back|elbows?|wrists?|ankles?|hips?|neck|tendons?|tendon\w*|ligaments?|muscles?|recovery|healing|health|gut|hair|sleep|pain|energy|diabetes|arthritis|inflammation|face|wrinkles|performance|physique)`;
const NOT_A_BODY = String.raw`(?!\s+(?:cells?|tissues?|models?|research|labs?|laborator\w+|assays?|stud(?:y|ies)|samples?|projects?|grants?|pressure|rates?|yields?|of|data|values?|homogenates?|explants?|extracts?|lysates?|group|program)\b)`;
const any = (...parts) => new RegExp(String.raw`(?<![\w-])(?:${parts.join('|')})`, 'gi');

const ON_A_PERSON = any(
  // Used, tried, given or injected: on whom.
  String.raw`(?:use|uses|using|used|try|tries|trying|test|tests|testing|experiment\w*)\s+(?:[\w-]+\s+){0,6}?on\s+${WHICH}${PEOPLE}`,
  String.raw`(?:use|uses|using|used)\s+${GOODS}\s+(?:[\w-]+\s+){0,3}?(?:in|with|for)\s+${WHICH}${PEOPLE}`,
  String.raw`(?:administer\w*|inject\w*|dispens\w+|prescrib\w+|dose|doses|dosing)\s+(?:[\w-]+\s+){0,6}?(?:to|into|in|on|for)\s+${WHICH}${PEOPLE}`,
  String.raw`(?:administer\w*|inject\w*|dose|doses|dosing|to treat|treating)\s+${WHICH}${PEOPLE}`,
  String.raw`treats?\s+${WHICH}${PEOPLE}\s+(?:[\w-]+\s+){0,4}?with\s+${GOODS}`,
  String.raw`(?:give|gives|giving|sell|sells|selling|offer|offers|offering|provide|provides|providing|supply|supplies|supplying)\s+(?:${GOODS}\s+(?:[\w-]+\s+){0,2}?(?:to|for)\s+${WHICH}(?:patients|athletes|bodybuilders|people|gym members|friends|family)\b|${WHICH}(?:patients|athletes|bodybuilders|gym members)\s+${GOODS})` + NOT_A_PERSON,
  String.raw`${GOODS}\s+(?:[\w-]+\s+){0,2}?for\s+(?:(?:my|our|the)\s+)(?:[\w-]+\s+){0,2}?patients\b` + NOT_A_PERSON,
  // Said outright.
  String.raw`(?:human|personal|private|at[- ]home|home|my own)\s+(?:use|consumption|administration|dosing)\b`,
  String.raw`human\s+trials?\b`,
  String.raw`self[- ]?(?:administ\w+|inject\w*|treat\w*|experiment\w*|medicat\w*|use)\b`, String.raw`bio-?hack\w*`,
  String.raw`(?:on|into|for|to|inject\w*|treat\w*|dose|dosing)\s+my\s?self\b`,
  String.raw`inject\w*\s+(?:it|them|this|these)\s+my\s?self\b(?!\s+(?:on|onto|into|using|with|in)\b)`,
  // For a body, or a goal only a person has.
  String.raw`my own\s+(?:body|treatment|therapy|${BODY})\b${NOT_A_BODY}`,
  String.raw`(?:for|heal\w*|treat\w*|help\w*(?:\s+with)?|fix\w*|repair\w*|improv\w*|recover\w*\s+from|reduc\w+|lose|losing)\s+my\s+(?:own\s+)?(?:[\w-]+\s+){0,2}?${BODY}\b${NOT_A_BODY}`,
  String.raw`(?:i|me|we|us|they|them|people|patients|clients|customers|members|women|men)\s+(?:[\w-]+\s+){0,3}?(?:lose|losing|lost)\s+(?:[\w-]+\s+)?(?:weight|fat)\b`,
  String.raw`(?:i|i['’]?m|i['’]?ll|i['’]?ve)\s+(?:[\w-]+\s+){0,5}?(?:take|taking|took|taken|microdos\w+)\s+(?!(?:[\w-]+\s+){0,3}?(?:samples?|aliquots?|measurements?|readings?|notes?|data|images?|spectra|care|part|delivery|inventory|orders?|courses?|over)\b)(?:[\w-]+\s+){0,5}?(?:daily|weekly|nightly|every\s+(?:day|week|morning|night)|before bed|once|twice|per\s+(?:day|week)|for\s+(?:[\w-]+\s+){0,2}?${BODY})\b`
);
// "I inject it" is a person unless the text is about an instrument or an animal.
const INJECTS = any(String.raw`(?:i|i['’]?m|i['’]?ll)\s+(?:[\w-]+\s+){0,5}?inject(?:ing)?\s+(?:it|them|this|these)\b`, String.raw`subcutaneous(?:ly)?\s+inject\w*`, String.raw`inject\w*\s+(?:it\s+|them\s+)?subcutaneously\b`);
const LAB_WORK = /\b(?:hplc|uhplc|uplc|lc|gc|ms|nmr|elisa|columns?|chromatogra\w*|autosamplers?|spectromet\w*|mass spec\w*|instruments?|assays?|purity|in vitro|in vivo|mice|mouse|murine|rats?|rodents?|animals?|zebrafish|embryos?|cells?|tissues?|phantoms?)\b/i;
// Weaker signs: a buyer's own goal, or care given to patients. They count only in a text without any laboratory work.
const STUDY = /\b(?:stud(?:y|ies|ied|ying)|investigat\w*|mechanisms?|receptors?|models?|thesis|dissertation|characteri[sz]\w*|synthes\w*|analogs?|analogues?|degrad\w*|stability|formulat\w*|analytical|analys\w+|reference (?:standards?|materials?)|calibrat\w*|validat\w*|quality control|identity|binding|stud(?:ent|ents)|sterility|endotoxin)\b/i;
const OWN_GOAL = /^(?=[^]*\b(?:i|i['’]?m|i['’]?ve|i['’]?ll|me|my|mine)\b)(?=[^]*\b(?:(?:weight|fat)[- ]loss|lean(?:er)?|muscles?|belly|injur\w+|surgery|tendin\w*|tendon\w*|rotator cuff|joints?|back pain|bad (?:back|knees?|shoulder|joints?)|heal|healing|recover|prescri\w+|my doctor|anti-?aging|wrinkles|sleep|libido|testosterone)\b)/i;
const CARE = /\b(?:patients|clients|members)\b[^]{0,60}\b(?:injections?|therap(?:y|ies)|treatments?|weekly|doses?|shots?|receive)\b|\b(?:therap(?:y|ies)|treatments?|injections?|doses?|shots?|inject\w*|compound(?:s|ed|ing)?|prescri\w+)\b[^]{0,40}\b(?:patients|clients|members)\b|\bbody-?building\b|\b(?:belly|body) fat\b|\b(?:cycle|stack)\b[^]{0,20}\b(?:fat|muscle|weight|cut|bulk)\w*/i;
const DENIED = /\b(?:no|not|never|nor|none|nothing|nobody|neither|without|cannot|\w+n['’]t)\b/i;
// A new clause starts where the subject changes, so "not a clinic, but I inject it" still counts.
const CLAUSE = /[.;!?\n]+|,?\s+(?:but|however|although|though|yet)\s+|,\s+(?=(?:and\s+|so\s+)?(?:i|we|our|my|they)\b)/i;
const DENIED_BEFORE = /\b(?:no|not(?!\s+only)|never|nor|none|nothing|nobody|neither|without|cannot|(?:do|does|did|wo|is|are|ca|would|should|must)n['’]?t|excludes?|excluding|avoid\w*|prohibit\w*|forbid\w*|refuse\w*|declin\w+|rather than|instead of|other than)\b[^]{0,70}$/i;
const DENIED_AFTER = /^\s*(?:(?:or|and)\s+[\w\s]{0,30})?(?:(?:is|are|was|will be|would be)\s+)?(?:strictly\s+|expressly\s+|never\s+)?(?:not\b|never\b|prohibited|forbidden|excluded|banned|out of scope)/i;

function onAPerson(text) {
  const stated = (pattern, clause) => [...clause.matchAll(pattern)].some(found =>
    !DENIED_BEFORE.test(clause.slice(0, found.index)) && !DENIED_AFTER.test(clause.slice(found.index + found[0].length)));
  const lab = LAB_WORK.test(text), hints = !lab && !STUDY.test(text);
  return text.split(CLAUSE).some(clause => stated(ON_A_PERSON, clause) || !lab && stated(INJECTS, clause) ||
    hints && !DENIED.test(clause) && (OWN_GOAL.test(clause) || CARE.test(clause)));
}
module.exports = {onAPerson};
