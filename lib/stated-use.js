'use strict';

// Reads the answer to "What research are the materials for?". An application is approved on the spot only when
// the answer names laboratory work and nothing in it describes use on a person. We tell buyers we decline that
// use, so an answer that leaves either open waits for the owner.
const any = (...parts) => new RegExp(String.raw`(?<![\w-])(?:${parts.join('|')})`, 'gi');
// Up to so many words in between, none of them one of `not`.
const few = (most, not) => String.raw`(?:${not ? `(?!(?:${not})\\b)` : ''}[\w'-]+\s+){0,${most}}?`;

// What stands on a laboratory bench: an instrument that is run, a model, a standard. A buyer says "HPLC reports"
// and "lab tested" too, and "my MS" is multiple sclerosis, so those forms are left out.
const KIT = String.raw`(?:fplc|maldi|electrophores\w*|sds-page|columns?|autosamplers?|orbitrap|biacore|octet|fume hoods?|glove ?box(?:es)?|biosafety cabinets?|c18|sec-mals|sample loops?|plate readers?|instruments?|(?:on|onto|into) (?:the |a |our )?(?:lc|gc|ms|sec)|(?:lc|gc|ms|sec)[- ](?:methods?|systems?|runs?|detect\w+))\b`;
// An instrument that a certificate names as well: "verified by MS and HPLC".
const READOUT = String.raw`(?:u?hplc|uplc|(?:lc|gc)[-/ ]?ms|ms/ms|nmr|mass spec\w*|spectr(?:a|um|omet\w*|oscop\w*)|chromatogra\w*|by (?:the |a |our )?(?:lc|gc|ms|sec)|(?:lc|gc|ms|sec)[- ](?:analysis|spectr\w+))\b`;
const MACHINE = `${KIT}|${READOUT}`;
const MODEL = String.raw`(?<!\b(?:worked|works|shown|showed|proven|effective|success\w*|(?:been|was|were) tested) in )(?:in vitro|in vivo|ex vivo|in silico|agarose|mice|mouse|murine|(?<!gym )rats?|rodents?|zebrafish|fish|sea bass|trout|salmon|carp|tilapia|medaka|xenopus|frogs?|tadpoles?|oocytes?|embryos?|drosophila|elegans|larvae|chick eggs?|chickens?|hens|quail|rabbits?|ferrets?|voles?|gerbils?|sheep|ewes|lambs|cattle|cows|calves|goats|monkeys?|macaques?|marmosets?|primates?|pigs?|minipigs?|porcine|bovine|ovine|beagles?|hamsters?|cells?|cultures?|cultured|organoids?|organ-on-chip|explants?|hepatocytes?|neurons?|fibroblasts?|myotubes?|adipocytes?|monolayers?|membranes?|bacteria|biofilms?|lysates?|homogenates?|operant|(?:animal|disease|injury|healing|obesity|diet|epidermis|skin|tumou?r) models?)\b`;
const THINGS = String.raw`(?:assays?|bioassays?|elisa|immunoassays?|(?:reference|calibration|internal|analytical|working|external|peptide|suitability) standards?|(?:prepar|inject|run|dilut|weigh)\w* (?:the |each |our )?standards?|reference (?:materials?|compounds?|agonists?|substances?)|(?:micro)?arrays?|blanks?|triplicate|replicates?|aliquots?|(?<!\b(?:free|some|few|trial|any|a|product|your|send|sends|offer|offers|get|want|order|request|try) )samples|analytes?|calibra(?:tors?|nts?)|peaks|main peak|peak (?:areas?|heights?|purity)|retention times?|mobile phase|readouts?|(?:positive|negative|vehicle) controls?|analysts?|plasma)\b`;
const BENCH = [MACHINE, MODEL, THINGS, String.raw`(?:buffers?|reagents?)\b`].join('|');
// What a laboratory or a researcher is or does. Words about the product (purity, tested, reports, grade), a clinic,
// a pharmacy and a trial on people say nothing about that, and the bare word "research" has its own rule below.
const WORK = '(?:' + [
  String.raw`(?<!\b(?:third[- ]party|independent|outside|accredited|certified|your|their|home|garage|kitchen|(?:by|in|from|at|to) an?) )(?:inter-?)?lab(?:s|oratory|oratories)?(?![- ](?:accounts?|analysis|testing|rats?|coats?)\b)`,
  String.raw`universit\w+(?! (?:student|library|degree)\b)|institutes?|core facilit\w+|department of|cros?|r&d|biotech\w*|pharma(?:ceutical)? (?:industr\w+|compan\w+|customers?|clients?|development|sciences?)`,
  String.raw`thesis|dissertation|phd|postdoc\w*|doctoral|professor|academi\w+|grants?|(?:find|finding|discover\w*) (?:new )?(?:therap\w+|treatments|drug candidates|drugs)|structure[- ](?:and[- ])?activity`,
  String.raw`analytical|(?:\w*chemistry|\w*biology)(?! (?:degree|background|teacher|class|major|student|nerd)\b)|\w*crinolog\w*|neuroscien\w+|\w*physiolog\w+|\w*pharmacolog\w*|pharmacokinetic\w*|\w*toxicolog\w*|proteomic\w*|metabol(?:omic\w*|ites?)|epidemiolog\w*|forensic\w*|preclinical|bioanalytical|immunogenicity`,
  String.raw`methods? (?:development|validation|transfer|work|to (?:detect|measure|quantify|identify|separate|determine))|(?:our|validated|analytical|impurity|elisa|test|column|hplc) methods?|calibrat\w+|quantif\w+|(?<!\b(?:health|sun|cancer|blood) )screen(?:s|ed|ing)?|(?:we|i) test(?! (?:everything|anything)\b)`,
  String.raw`(?:method|assay|drug|formulation|process|product|sensor|biosensor|kit) development|(?:drug|target|lead|hit|biomarker) discovery|discovery (?:programs?|projects?|research|work|phase|stage)|develop(?:s|ed|ing)? (?:[\w/-]+ ){0,3}?(?:methods?|assays?|drugs?|formulations?|analog\w*|therap\w+|diagnostics?|tests?|kits?)`,
  String.raw`peptide mapping|dissolution|absorbance|fluorescen\w+|biophysic\w*|calorimetr\w+|plasmon|light scattering|circular dichroism|titrations?|excipients?|adsorption|hydrogels?|amyloid\w*|epitheli\w+|islets?|secretion|uptake|nanoparticles?|liposom\w+|cryo-?em|crystall\w+|particle sizes?|particulates?|turbidity|viscosity|(?:drug|oral|peptide) delivery|delivery systems?|protein (?:engineering|expression|folding)|(?:mis|re)?folding|transfect\w+|express(?:ed|ing|ion)|enzym\w+|cleav\w+|proteoly\w+|proteases?|peptidases?|ligands?|antagonis\w+|microsom\w+|perfus\w+|(?:at|on) the bench|bench(?:[- ]?top)? (?:research|work|stud\w+|experiments?|science)|incubat\w+|pipett\w+|isotop\w+|fill weights?|animal (?:data|studies|work)|(?:we|i) (?:make|manufacture|produce) (?:[\w-]+ ){0,2}?peptides`,
  String.raw`immobili[sz]\w+|spr|microfluidic\w*|(?:run|ran|running|load\w*|resolv\w+|separat\w+) (?:[\w-]+ )?on (?:an? |the )(?:[\w-]+ )?gels?|gel electrophoresis|affinity (?:chromatography|purification|columns?)|size[- ]exclusion|ion[- ]exchange|reversed?[- ]phase|trypsin\w*|tryptic|spectral librar\w+|western blots?|immunoblot\w*|agarose|polyacrylamide`
].join('|') + String.raw`)\b`;
const LAB = any(KIT, MODEL, THINGS, WORK);
// Words a buyer uses about the goods and the seller as well: "verified by MS and HPLC", "good stability", "the receptor
// binding is stronger", "through quality control", "a company with real scientists". They name work only where the
// answer says that somebody works with them: see works().
const EITHER = any(READOUT, '(?:' + [
  String.raw`buffers?|reagents?|scientists?|technicians?|\w*chemists?|\w*biologists?|(?<!\b(?:third[- ]party|independent|certificates? of) )analy[sz](?:e|es|ed|ing|is)`,
  String.raw`quality control|qc|validat(?:e|es|ed|ing|ion)|characteri[sz](?:e|es|ed|ing|ation)|synthesis|synthesi[sz](?:e|es|ed|ing)|purification|filtration|(?:bio)?sensors?`,
  String.raw`measur\w+(?! (?:(?:out|the|each|a|my|his|her) )*(?:my|doses?|dosage|units?|amounts?|weight|waist|blood|everything|anything)\b)|(?:verif\w+|confirm\w*|check\w*|determin\w+|test(?:s|ing)?) (?:the |each )?(?:declared |stated )?(?:doses?|purity|identity|content|potency)|(?:potency|sterility|identity|release|stability|endotoxin|proficiency) test(?:s|ing)?|test(?:s|ing)? (?:[\w-]+ ){0,6}?for (?:identity|sterility|endotoxin|contaminants?|impurit\w+|potency)`,
  String.raw`stability|degrad\w+|solubility|aggregat\w+|clump\w*|precipitat\w+|kinetics|binding|receptors?(?! agonists?\b)|mechanisms?|pathways?|signall?ing|(?:sterility|endotoxin)(?! (?:tested|free|reports?)\b)|impurit\w+|contaminants?|label claims?|dose-response|formulat\w+|discovery`,
  String.raw`shelf[- ]life|storage conditions|during storage|antibod(?:y|ies)|lyophili[sz]ation|oxidation|deamidation|isomeri[sz]ation|racemi[sz]ation`,
  // What an enforcement laboratory is sent, and what it checks it against.
  String.raw`what(?:'s| is)(?: actually| really)? (?:in|inside|on)|the label|police|customs|seized|counterfeit\w*|(?:state|federal|government|regulatory|public health) (?:agenc\w+|authorit\w+|bod(?:y|ies))|surveillance`
].join('|') + String.raw`)\b`);
// The question asks "What research are the materials for?", and a buyer answers in its words: "testosterone
// alternatives research", "to study how it affects skin and hair". So "research" and "study" name work only beside
// something a laboratory has or does, or as the bare formula: an answer that says nothing but that, the product and
// what it is not for. "For research purposes only. Not for human use." "Research on GLP-1 receptor agonists."
// "Research for people" and "therapeutic research" are not that formula: people stand in it only behind a "not".
const FORMULA = /^(?=[^]*\b(?:research|stud(?:y|ies))\b)(?:\W*(?:for|the|these|those|this|it|they|is|are|will|be|used|use|intended|strictly|purely|solely|only|just|all|general|scientific|basic|internal(?= (?:research|development|stud(?:y|ies)|projects?|work)\b)|materials?|peptides?|products?|compounds?|research|stud(?:y|ies)|purposes?|and|development|work|projects?|applications?|ruo|of|in|on|into|with|a|an|new|novel|receptors?|agonists?|analog(?:ue)?s?|hormones?|incretins?|therapeutics|[a-z]{2,5}-?\d+\w*|(?!peptides?\b)\w+(?:tide|relin)s?)\b)+\W*$/i;
const NOT_FOR_WHOM = String.raw`(?:humans?|animals?|veterinary|people|consumption|resale|diagnostic|therapeutic|clinical|medical)`;
const NOT_FOR = new RegExp(String.raw`\b(?:not|no|never|neither)(?:[ -](?:for|to|be|being|used|use|in|on|any|intended|meant|suitable|approved|ever))*[ -]${NOT_FOR_WHOM}\b(?:,? (?:or|and|nor)(?: (?:for|in|on|to|any|other))*[ -]${NOT_FOR_WHOM}\b|, (?:human|animal|veterinary|diagnostic|therapeutic|clinical|medical)\b|[ -](?:${NOT_FOR_WHOM}|use|purposes?)\b)*`, 'gi');
// "I am not a lab" and "not a company or a lab" name none. Nor does what a buyer has only read: "it worked in
// mice", "the rat studies look good", "research shows".
const NO_LAB = /\b(?:no|not|never|nor|without|\w+n't)\s+(?:(?:an?|the|any)\s+)?(?:[\w-]+\s+(?:or|nor)\s+)?(?:[\w-]+\s+){0,3}$|\b(?:according to|based on|read|seen|heard|(?:lots?|plenty|tons|loads) of)(?: (?:the|some|all|recent|about|that|those|these|published|animal))* $|\bi\s+(?:read|saw|have\s+seen|heard|watched|found|came\s+across)\s+(?:an?|the|some|that|about)\b[^.;]{0,40}$/i;
const READ = /^(?:[\w-]+ ){0,2}?(?:research|stud(?:y|ies)|data|results|papers?|literature|evidence)(?:(?: [\w-]+){0,2}? (?:shows?|showed|suggests?|looks?|looked|seems?|says?|said|indicates?|proves?|proved|backs?|supports?|(?:is|are|was|were) (?:very |so |really |quite )?(?:promising|encouraging|clear|convincing|compelling|conclusive|impressive|solid|strong|good|positive|enough|sufficient))| (?:on|about|behind) (?:it|this|them|these|those|that))\b/i;
// And a word that only describes the goods: "HPLC purity", "mass spec confirmed", "cell culture grade", "lab tested".
// "We run HPLC purity checks" runs the instrument; "we run lab tested peptides" is how a gym says it takes them.
const OF_THE_GOODS = /^(?:[- ](?!(?:and|or|for|of|with|to|by|in|on)\b)[\w-]+)?[- ](?:grade|quality|purity|pure|tested|confirmed|verified|certif\w*|reports?|results|sheets?|traces?|printouts?|paperwork|documentation|coas?|done|included|available)\b( (?:checks?|tests?|testing|analys[ei]s|assays?|methods?|determinations?|measurements?)\b)?/i;
// "With the best pharmacokinetics" picks goods off a shelf.
const PICKED = /\b(?:with|has|have|got|wants?|needs?|for)\s+(?:the\s+)?(?:best|better|cleanest|highest|longest|strongest|purest|newest|good|great|proper|real|(?:most|more)\s+[\w-]+)\s+(?:[\w-]+\s+)?$/i;
const RUN = /\bwe (?:run|perform) (?:our |an? |the )?$/i;
const named = (text, index, word) => {
  const goods = OF_THE_GOODS.exec(text.slice(index + word.length, index + word.length + 60));
  const before = text.slice(Math.max(0, index - 60), index);
  return !NO_LAB.test(before) && !PICKED.test(before) && !READ.test(text.slice(index, index + 90)) && (!goods || Boolean(goods[1]) && RUN.test(text.slice(Math.max(0, index - 20), index)));
};
const names = (pattern, text) => [...text.matchAll(pattern)].some(({index, 0: word}) => named(text, index, word));
// Where somebody works with a word of EITHER. The writer does it: "we measure", "our team checks", "trying to work
// out", "comparing". Or it is named as work: "stability study", "stability of peptides in serum", "our HPLC", "into
// the mass spectrometer", research on it. Asking the seller how to measure a dose is no work.
const STUDIED = String.raw`(?:stud(?:y|ies|ied|ying)|investigat\w+|examin\w+|explor\w+|measur\w+|quantif\w+|determin\w+|analy[sz]\w+|test(?:s|ed|ing)?|check(?:s|ed|ing)?|compar\w+|characteri[sz]\w+|validat\w+|verif\w+|confirm\w*|evaluat\w+|assess\w*|monitor\w*|profil\w+|screen\w*|identif\w+|detect\w*|develop\w*|optimi[sz]\w+|calibrat\w+|runs?|running|perform\w*|conduct\w*|carry\s+out|look(?:s|ing)?\s+(?:at|into)|figur\w+\s+out|work(?:s|ing)?\s+(?:out|on)|find(?:s|ing)?\s+out|understand\w*|see\s+(?:if|whether|how|why)|build\w*|prepar\w+|synthesi[sz]\w+|purif\w+|teach\w*|train\w*|research(?:es|ing)?|map(?:s|ping)?|record\w*|observ\w+|report\w*|releas\w+|supply|supplies|make|makes|order\w*|purchas\w+|weigh\w*|dissolv\w+|dilut\w+|takes?\s+(?:[\w-]+\s+)?(?:readings?|measurements?|aliquots?|weights?))`;
const AT_WORK = new RegExp(String.raw`(?<!\bhow\s+(?:do|does|did|should|would|can|could|to|much|many)\s+)\b(?:(?:we|i)(?:'ll|'ve|'re|'m)?|(?:our|my|the)\s+(?:[\w-]+\s+)?(?:lab\w*|team|group|unit|department|company|staff|analysts?|students?|facility|institute|core|service)|trying\s+to|(?:aim|goal|plan|idea|purpose|point|job|task|interest)\s+is\s+to|in\s+order\s+to|used\s+to)\s+(?:(?:will|would|can|also|then|first|routinely|currently|mainly|only|just|often|usually|regularly|now|still|always|(?:have|need|want|plan|try|aim|intend|hope|wish|like|going|trying|aiming|planning)\s+to|are|am|is|will\s+be|have\s+been|do|did)\s+)*${STUDIED}\b|^\W*(?:to\s+)?(?:stud(?:y|ying)|investigat\w+|examin\w+|explor\w+|measur\w+|quantif\w+|determin\w+|analy[sz]\w+|testing|checking|compar\w+|characteri[sz]\w+|validat\w+|evaluat\w+|assess\w*|monitoring|profiling|screening|identif\w+|develop\w*|optimi[sz]\w+|calibrat\w+|teaching|training|researching|looking\s+(?:at|into)|working\s+(?:on|out)|figuring\s+out)\b|\b(?:for|by|when|while|of|in|after|before)\s+(?:studying|investigating|examining|measuring|quantifying|determining|analy[sz]ing|comparing|benchmarking|characteri[sz]ing|evaluating|assessing|monitoring|profiling|screening|identifying|developing|optimi[sz]ing|calibrating|teaching)\b|(?<!\b(?:that|which|who|been)\s+)\b(?:is|are|was|were|will\s+be)\s+(?:(?:then|also|first|routinely|later)\s+)?(?:analy[sz]ed|measured|quantified|identified|determined|monitored|recorded|collected|incubated|compared|spiked|dissolved|diluted|stored|weighed)\b`, 'i');
const STUDY = any(String.raw`(?:research|stud(?:y|ies)|experiments?|projects?|investigations?|coursework|practicals?)\b(?!\s+(?:grade|use\s+only|chemicals?|peptides?|purposes)\b)`);
const SO_CALLED = /\b(?:says?|said|states?|labell?ed|marked|sold|listed|advertised|writing|write|wrote|put|putting|typed?|typing|say|call(?:ed|ing)?\s+it)\s+(?:it(?:'s|\s+is)\s+)?(?:(?:for|as)\s+)?["']?$/i;
// "With good stability", "has been characterized", "need the buffer", "see the chromatogram": what the goods have,
// what was done to them before they were sold, what comes in the box.
const HAS_IT = /\b(?:with|has|have|having|had|been|through|offers?|includ\w+|comes?|came|provid\w+|sends?|sent|wants?|needs?|sees?|show\w*|gets?|got|receiv\w+|publish\w*|post\w*|buy\w*|expect\w*|requir\w+|looking\s+for|interested\s+in|good|great|better|best|excellent|high|higher|highest|proven|superior|real|proper|properly|decent|reliable|guaranteed|your|their|its|whose|(?:that|which)\s+(?:was|were|is|are|(?:has|have)\s+been))\s+(?:(?:the|a|an|any|some|your|their|its|own|in-house|full|complete|more|proper|properly|fully|independently)\s+)*$/i;
const OURS = /\b(?:our|my)\s+(?:(?:own|new|old|in-house)\s+)?$/i;
const INTO_IT = /\b(?:into|onto|on|using|via|through)\s+(?:the|an?|our|my)\s+(?:[\w-]+\s+){0,2}$/i;
const A_STUDY_OF_IT = /^(?:[- ][\w-]+)?[- ](?:(?:stud(?:y|ies)|runs?|experiments?|work|assays?|programs?|projects?|protocols?|methods?|research|profiling|measurements?|curves?|practicals?|courses?|training|development|validation|core)\b|(?:of|in|under|at|across|during|after|over|versus|vs|between|against|upon|following|using|via|towards?|for)\s+(?!(?:transit|shipping|the\s+(?:fridge|freezer|mail|post|price|money)|my|me|us|our|each|every|all|sale|you|your)\b))/i;
// A question to the seller, and a check of the seller before a bigger order, are shopping.
const SHOPPING = /\bbefore\s+(?:(?:i|we)\s+)?(?:buy\w*|order\w*|purchas\w+|commit\w*|an?\s+(?:bigger|larger|bulk|big|large|second|repeat)\s+order)|\b(?:of|in|on|about)\s+your\s+(?:vials?|products?|peptides?|stuff|batch\w*|goods|quality|compan\w+)\b|\b(?:other|current|previous|another|last|usual)\s+(?:vendors?|suppliers?|sellers?|sources?)\b|\byour\s+(?:site|website|web\s?page|listing|page|ad|description|reviews?)\b/i;
const READS_OUT = new RegExp('^' + READOUT + '$', 'i');
const works = text => {
  const ends = [...text.matchAll(CLAUSE)].map(end => [end.index, end.index + end[0].length]), framed = new Map();
  return [...text.matchAll(EITHER)].some(({index, 0: word}) => {
    const from = ends.findLast(end => end[1] <= index)?.[1] ?? 0, end = ends.find(end => end[0] >= index + word.length), clause = text.slice(from, end?.[0]), at = index - from;
    const before = clause.slice(Math.max(0, at - 60), at), after = clause.slice(at + word.length, at + word.length + 60);
    if (!named(clause, at, word) || end && text.slice(...end).includes('?') || SHOPPING.test(clause)) return false;
    if (OURS.test(before) || READS_OUT.test(word) && INTO_IT.test(before)) return true;
    if (HAS_IT.test(before)) return false;
    if (!framed.has(from)) framed.set(from, AT_WORK.test(clause) || [...clause.matchAll(STUDY)].some(found => named(clause, found.index, found[0]) && !SO_CALLED.test(clause.slice(Math.max(0, found.index - 40), found.index))));
    return A_STUDY_OF_IT.test(after) || framed.get(from);
  });
};
const labWork = text => names(LAB, text) || works(text);
// A model excuses what is done to it, and work before a trial excuses the trial: in the same part of the sentence.
const ON_THE_BENCH = any(BENCH);
const BEFORE_A_TRIAL = any(String.raw`(?:preclinical|non-?clinical|bioanalytical|analytical|toxicolog\w*|methods?|animal (?:data|studies|work))\b`);
// What a researcher calls "my": the laboratory, the work, an instrument, an order. "My fridge", "my elderly father"
// and "my knee" are the writer's own life, and "my labs" are a patient's blood results.
const MINE = String.raw`(?:(?:own|current|new|old|first|last|next|previous|usual|main|only|small|former|future|whole|final|graduate|doctoral|master'?s|senior|peptide|personal)\s+)*(?:use|consumption|name|e-?mail|address|phone|order\w*|account|application|questions?|understanding|knowledge|background|interests?|goals?|aims?|role|job|position|title|training|field|focus|career|experience|plans?|intention|purpose|needs?|requirements?|suppliers?|vendors?|stock|inventory|shipment|shipping|billing|contact|delivery|invoice|payment|purchas\w+|apologies|thanks|request|concern|opinion|view|work|data|results?|samples?|standards?|cells?|analys[ei]s|patients?|clients?|customers?|compan\w+|employer|business|firm|supervisor|advis[eo]r|pi|principal|professor|boss|manager|director|colleagues?|co-?workers?|students?|staff|team|group|department|collaborators?|courses?|class(?:es)?|teaching)\b|(?:[\w'/-]+\s+){0,2}?(?:lab(?!s\b|[- ](?:work|tests?|results?|values|numbers|panel)\b)|laborator\w+|research|thesis|dissertation|phd|project\w*|institut\w+|universit\w+|stud(?:y|ies)|experiments?|assays?|methods?|(?:reference|calibration|internal|working) standards?|cell lines?|cultures?|mice|mouse|rats?|models?|instruments?|columns?|u?hplc|uplc|fplc|(?:lc|gc)[-/ ]?ms|ms/ms|nmr|mass spec\w*|detectors?|autosamplers?|grant|papers?|publications?|bench(?! press)|facilit\w+|back pressure|recovery rates?\s+(?:on|of|from|in|for|with))\b`;

const SAMPLE = String.raw`(?:samples?|derived|cells?|tissues?|serum|sera|plasma|blood|urine|biops\w+|specimens?|biobank\w*)`;
// "Patient serum" and "our patients' plasma" are samples, not people.
const NOT_A_PERSON = String.raw`(?!'?s?'?[\s-](?:(?!and\b|or\b)[\w-]+[\s-])?${SAMPLE}\b)`;
const WHICH = String.raw`(?:(?:a|an|the|our|my|your|their|all|any|each|every|these|those|other|some|many|few|several|own|paying|his|her|healthy|obese|adult|diabetic|injured|elderly|live|real|male|female|weight[- ]loss)\s+){0,4}`;
// "In overweight adults", "to trained cyclists", "on twelve students": how a study or a sale counts and sorts them.
const SOME = WHICH + String.raw`(?:(?:overweight|older|younger|young|middle-aged|trained|untrained|sedentary|active|competitive|amateur|professional|recreational|college|local|fellow|willing|consenting|two|three|four|five|six|eight|ten|twelve|twenty|thirty|forty|fifty|sixty|hundred|(?:a\s+)?dozen|\d+)\s+){0,2}`;
const FOLK = String.raw`patients|clients|customers|people|persons|humans|athletes|bodybuilders|volunteers|adults|members|guests|individuals|friends|anyone|someone`;
// People by what they are to a study, a workplace, a sport or a shop. No animal is called any of these.
const MORE_FOLK = String.raw`staff(?:\s+members)?|employees|colleagues|co-?workers|students|participants|subjects|cyclists|runners|swimmers|rowers|lifters|players|consumers|end\s+users|men|women|seniors|founders|everyone|everybody|each\s+other|one\s+another|human\s+beings`;
const ONE_OF = String.raw`(?:patient|client|person)(?=\W*(?:$|[,.)]|with\b|at\b|in\b|for\b|who\b|to\b))|human (?:subjects?|volunteers?|participants?|beings?)|me|us|myself|ourselves|themselves|yourself`;
const PEOPLE = String.raw`(?:${FOLK}|${ONE_OF})\b` + NOT_A_PERSON;
const ANYONE = String.raw`(?:${FOLK}|${MORE_FOLK}|${ONE_OF})\b` + NOT_A_PERSON;
// Never clients or customers alone: a laboratory has those too.
const PUBLIC = String.raw`(?:patients|athletes|bodybuilders|cyclists|runners|swimmers|rowers|lifters|players|people|adults|individuals|guests|gym members|friends|family|consumers|end\s+users|subscribers|followers|interns|teammates|dieters|biohackers|gym-?goers|men|women|seniors|employees|staff(?:\s+members)?|volunteers|participants|(?:general\s+)?public(?!\s+(?:health|universit\w+|institut\w+|laborator\w+|agenc\w+|sector|bod(?:y|ies)|research|hospitals?|authorit\w+)))\b`;
// The same people as single words, for the signs below that look at the word before a verb or after "by" and "to".
const set = (...lists) => new Set(lists.join(' ').split(' '));
const SERVED = 'patient person human athlete volunteer participant adult man woman patients people persons humans athletes bodybuilders cyclists runners swimmers rowers lifters players volunteers participants subjects students adults men women seniors guests individuals friends consumers anyone someone everyone everybody';
const BUYERS = 'clients customers members users subscribers followers', FIRM = 'staff employees colleagues coworkers co-workers founders founder owner owners director boss manager ceo';
// What is no person, for the signs that take any other word before the verb as one: a model, a thing, or no noun at all.
const NO_ONE = set('mice mouse rat rats rodent rodents animal animals monkey monkeys pig pigs rabbit rabbits hamster hamsters zebrafish fish trout salmon frog frogs sheep cattle cows goats chicken chickens ferret ferrets larvae embryo embryos eggs oocyte oocytes cell cells sample samples standard standards blank blanks aliquot aliquots column columns hplc uhplc uplc fplc lc gc ms nmr autosampler autosamplers instrument instruments vial vials assay assays method methods protocol protocols run runs step steps reaction reactions tissue tissues culture cultures plates wells receptor receptors enzyme enzymes',
  'lab labs laboratory laboratories group groups department institute company facility university core unit peptide peptides compound compounds material materials solution solutions mixture mixtures extract extracts fraction fractions preparation preparations product products onto into', 'nobody no-one noone none nothing we i you it they he she this that these those which who what and or but then to not also can will would should could may might must do does did have has had is are was were be been being if when while so as than of in on at by for with from the a an our my your their his her its there here how why please just only still now never always often usually sometimes already first later afterwards');
const among = (found, folk) => found.groups.who.toLowerCase().split(/\s+/).some(word => folk.has(word));
const somebody = found => !among(found, NO_ONE);
const SUBJECT = String.raw`(?<!\b(?:how\s+many|number\s+of|proportion\s+of|share\s+of|whether|if)\s+)(?<who>[\w-]+)(?:\s+(?:in|at|of|from|on)\s+(?:the|our|my|this|that)\s+[\w-]+)?(?:,?\s+(?:who|that))?\s+(?:(?:will|would|can|could|may|might|also|then|all|each|do|does|did|still|now|already|usually|sometimes|just|have|has|is|are|were|free\s+to|allowed\s+to|welcome\s+to)\s+){0,3}`;
const DRUG = String.raw`(?:semaglutide|tirzepatide|retatrutide|ozempic|wegovy|mounjaro|zepbound|bpc(?:[- ]?157)?|tb[- ]?500|glp-?1s?|trt|hgh|reta|tirz|sema)`;
const GOODS = String.raw`(?:it|them|this|these|those|(?:the |these |your |our |some )?(?:peptides?|materials?|products?|vials?|compounds?|injections?|shots?|doses?|kits?|medications?|${DRUG}))`;
const AMOUNT = String.raw`\d[\d.,]*\s?(?:mg|mcg|ug|iu|units?|ml)\b`;
const CARE = String.raw`(?:therap(?:y|ies)|treatments?|injections?|shots?|jabs?|infusions?|doses?)`;
// What a buyer wants for a body. A laboratory names these too, with the model it studies them in.
const WISH = String.raw`(?:(?:weight|fat)[- ]?loss|weight management|slimming|appetite (?:control|suppress\w+)|(?:curb\w*|reduc\w+|suppress\w*|control\w*|kill\w*|lower\w*|less|my|your) appetite|anti[- ]?ag(?:e|ing)|longevity|bodybuilding|muscle (?:growth|gain|development|building|mass)|(?:faster|quicker|better|injury|workout|muscle|athletic|sports?) recovery|recovery (?:research|stud\w+|after|times?|purposes|peptides?)|healing|sleep|skin (?:care|rejuvenation|health)|fine lines|wrinkles|pain|tendon repair|tanning|a tan|libido|sexual (?:health|function|performance)|well-?being|wellness|fitness|workouts?|lifestyle|hair (?:growth|loss|regrowth)|nootropic\w*|cognitive (?:enhancement|performance|function)|(?:athletic|sports?|gym|physical|mental) performance|performance (?:enhanc\w+|research|peptides?|purposes)|memory|mood|anxiety|stamina|endurance|side effects?|benefits?|dosage(?! forms?)|(?:peptide|hormone|replacement|injection) therap(?:y|ies)|pregnan\w+|conceiv(?:e|ing)|menopaus\w+|(?<!\b(?:public|animal|of|global|environmental|occupational) )health(?! (?:sciences?|system|authorit\w+|agenc\w+|departments?|laborator\w+|canada|england)\b))`;
// These have a meaning on the bench too ("our focus", "ionic strength", "recovery from the column"), so they are a
// wish only after "for" or "help".
const GOAL = String.raw`(?:recovery|(?:more )?energy|cutting|a cut|bulking|focus|concentration|immunity|strength)`;
// What an analyst injects, and what loses weight in a study, in one word.
const ON_IT = String.raw`mice|mouse|rats?|rodents?|animals?|monkeys?|pigs?|rabbits?|hamsters?|zebrafish|fish|sea bass|trout|salmon|frogs?|sheep|cattle|cows|goats|chickens?|ferrets?|larvae|embryos?|eggs|oocytes?|cells?|samples?|standards?|blanks?|aliquots?|columns?|u?hplc|uplc|fplc|lc|gc|ms|nmr|autosamplers?|instruments?|vials?`;
const OFTEN = String.raw`(?:once|twice|daily|weekly|nightly|(?:every|each|per|a)\s+(?:day|week|night|morning|evening|month|other\s+day|\w+day)\b)`;
const TESTED = String.raw`(?:test\w*|analy\w+|profil\w+|quality control|qc|stability|determin\w+|check\w*|compar\w+|identif\w+|screen\w*)`;
const SOLD = String.raw`(?:labell?ed|marketed|sold|approved|licensed|intended|manufactured|advertised|authori[sz]ed|registered|products?|drugs?|medicines?|peptides)`;

// Said outright. A "no" that belongs to the statement takes it back, see below.
const SAID = any(
  // Used, tried, studied, given or injected: on whom. A laboratory tests what a pharmacy prepares for patients, and
  // checks the dose in a vial: it gives nothing to anyone. Research into ways of treating patients treats nobody.
  '(?:' + [
    String.raw`(?:use|uses|using|used|try|tries|trying|tried|test|tests|testing|tested|experiment\w*|stud(?:y|ies|ying)|research|trial(?:s|l?ing|l?ed)?)\s+${few(6)}on`,
    String.raw`(?:administer\w*|inject\w*|shots?|jabs?|dispens(?:e|es|ing)|prescrib\w+|dose|doses|dosing)\s+${few(6, String.raw`they|vials?|prepared?|dispensed|pharmac\w+`)}(?:to|into|in|on|for)`,
    String.raw`appl(?:y|ies|ied|ying)\s+${few(4)}(?:to|on|onto)`,
    String.raw`(?:administer\w*|inject\w*|dose|doses|dosing|(?<!\b(?:ways?|methods?|approach\w*|means)\s+(?:of\s+|for\s+|to\s+)?)treat(?:s|ing)?)`
  ].join('|') + String.raw`)\s+${SOME}${ANYONE}`,
  String.raw`(?:use|uses|using|used)\s+${GOODS}\s+${few(3)}(?:in|with|for)\s+${WHICH}${PEOPLE}`,
  String.raw`we\s+(?:all|each|both)\s+(?:take|takes|taking|took|inject|injecting|drink|swallow|try|trying)\s+(?:it|them|this|these|those|${AMOUNT})`,
  String.raw`(?:nurses?|doctors?|physicians?|clinicians?|practitioners?|providers?|injectors?|medics?)\s+(?:(?:who|then|will|can|also)\s+)*(?:administer|inject|give|dose|prescribe|dispense)s?\b`,
  String.raw`(?:put|puts|putting|fill\w*|load\w*|press\w*|compound\w*|repackag\w+|re-?pack\w*|bottl\w+|encapsulat\w+|mak(?:e|es|ing)|made)\s+${few(3)}(?:in|into)\s+${few(2)}(?:capsules|nasal\s+sprays?|sprays|pills|tablets|gummies|troches|lozenges|creams?|lotions?|serums|drops|pens)\b`,
  String.raw`treat(?:s|ing)?\s+(?:my|our)\s+${few(2)}(?:patients|clients|members|customers)\b`,
  String.raw`(?:give|gives|giving|gave|given|hand(?:s|ed|ing)?(?:\s+out)?|pass(?:es|ed|ing)?\s+on|distribut\w+|post(?:s|ed|ing)?|mail(?:s|ed|ing)?|sell|sells|selling|resell\w*|resale|offer\w*|provid\w+|suppl(?:y|ies|ying)|compound(?:s|ing)?(?!\s+pharmac)|ship(?:s|ping)?)\s+(?:${few(4, String.raw`training|data|results|reports?|advice|support|services?|access|feedback|lectures?|courses?|certificates?|standards?|samples|methods?`)}(?:to|for)\s+${SOME}${PUBLIC}|(?:(?:my|our|the|their)\s+)?(?:patients|athletes|bodybuilders|gym members)\s+${GOODS})` + NOT_A_PERSON,
  String.raw`(?:sell\w*|resell\w*|suppl\w+|distribut\w+|ship\w*|provid\w+)\s+${few(3)}(?:clinics|med(?:ical)?[- ]?spas?|spas|gyms|doctors|physicians|practitioners|salons)\b`,
  String.raw`(?:offer\w*|provid\w+|giv\w+)\s+${few(4)}${CARE}\s+${few(2)}(?:to|for)\s+(?:(?:my|our|the|their)\s+)?(?:clients|members|customers)\b`,
  String.raw`for\s+(?:the|their)\s+${few(2)}patients\b` + NOT_A_PERSON,
  String.raw`(?:use|used)\s+by\s+(?:my|our)\s+${few(1)}(?:patients|clients|members|athletes|customers|community|subscribers|followers|team|staff|friends|family)\b` + NOT_A_PERSON,
  String.raw`in\s+${WHICH}(?:(?:human\s+)?volunteers\b|(?:adults|people|patients|men|women)\s+with\b)` + NOT_A_PERSON,
  String.raw`for\s+${few(2)}human\s+(?:research\s+)?(?:participants|subjects|volunteers)\b`,
  String.raw`(?:personal|private|at[- ]home|home|my(?:\s+own)?|(?:their|his|her|your)\s+own)\s+(?:use|consumption|administration|dosing|purposes|reasons)\b`,
  String.raw`(?:personal|private|self)[- ](?:research|experiment\w*|testing|trial|project|stud(?:y|ies))\b(?!\s+(?:institut\w+|lab\w*|compan\w+|foundation|organi[sz]ation|facilit\w+|cent(?:er|re)|group|universit\w+))`,
  // A laboratory may test what others sell for human use. Said of these goods, it is the use.
  String.raw`(?<!\b${TESTED}\b[^.;!?]{0,90}?\b${SOLD}\s+['"]?for\s+)human\s+(?:use|consumption|administration|dosing)\b`,
  String.raw`(?:our|my)\s+(?:(?:own|first|next|planned|upcoming|ongoing|current|small|pilot|new|phase\s+\w+)\s+){0,3}(?:human|clinical)\s+trials?\b`,
  String.raw`self[- ]?(?:inject\w*|treat\w*|experiment\w*|medicat\w*|use|dos\w+)\b`, String.raw`bio-?hack\w*`,
  String.raw`(?:my own|i am|i'?m|we are|we're|be|as)\s+(?:the\s+|an?\s+|my own\s+|our own\s+|your\s+)?(?:(?:only|sole|research|study|test|trial|human|first)\s+){0,2}(?:guinea pigs?|subjects?|lab rats?|participants?)\b(?!\s+of\b)`, String.raw`my own\s+experiments?\b`,
  String.raw`subjects?\s*(?:is|are|:|will be)\s*(?:me|myself|us|ourselves)\b`,
  String.raw`(?:on|into|for|to|inject\w*|treat\w*|dose|dosing|jab\w*)\s+my\s?self\b`,
  String.raw`(?:use|uses|using|used|try|tries|trying|take|taking|inject\w*|dose|dosing)\s+${GOODS}\s+(?:on\s+)?(?:my\s?self|ourselves|himself|herself|themselves)\b`,
  String.raw`(?:on|in|into|(?<!\bkeep\w*\s+(?:[\w-]+\s+){0,3})to|inject\w*|treat\w*|dos(?:e|es|ed|ing)|jab\w*|medicat\w+)\s+(?:ourselves|himself|herself)\b`, String.raw`(?:on|inject\w*|treat\w*|dos(?:e|es|ed|ing)|jab\w*|medicat\w+)\s+themselves\b`,
  String.raw`(?:for|by|on|to)\s+(?:the\s+|our\s+)?(?:nurses|doctors|staff|employees|team|owners?|founders|members|clients|patients|athletes|users|customers|students|people|guys)\s+themselves\b`,
  String.raw`(?:their|his|her|your|our|my)\s+own\s+(?:needs|benefit|goals|health|bod(?:y|ies))\b`,
  String.raw`help\s+(?:them|our|your|him|her)sel(?:f|ves)\b`, String.raw`(?:hand|give|pass|shar)\w*\s+${GOODS}\s+(?:out|away|around)\b`, String.raw`sampl\w+\s+the\s+(?:goods|products?|merchandise|wares)\b`, String.raw`per\s+(?:person|head|member|user|client|patient|employee)\b`,
  String.raw`(?:weight(?:[- ]loss)?|wellness|longevity|slimming|a?esthetic|hormone|trt|anti-?ag(?:e|ing))\s+clinics?\b`, String.raw`agrees?\s+to\s+(?:an?\s+|the\s+)?(?:injections?|dose|shot|jab)\b`, String.raw`(?:real|actual|live|living)\s+(?:person|people|humans?|human\s+beings?)\b`,
  // "The whole office is on retatrutide." Research is on it too, and says so.
  String.raw`(?<!\b(?:focus|research|work|projects?|thesis|stud(?:y|ies)|papers?|emphasis|interest|data|publications?|experiments?)\s+)(?:is|are|am|were|was)\s+(?:all\s+|both\s+|now\s+|currently\s+)?on\s+(?:it|them|${DRUG})\b(?!\s+(?:stud\w+|stability|research|projects?|assays?|analog\w*|work|receptor\w*|formulat\w+|methods?|synthesis|analys[ei]s|development|impurit\w+|degradation|pharmacokinetic\w*|quantif\w+)\b)`,
  String.raw`who(?:m?ever)\s+${few(4)}(?:wants?|needs?|asks?|likes?|fancies|agrees?|volunteers?)\b`, String.raw`(?:anyone|anybody|those)\s+who\s+(?:wants?|asks?|needs?)\b`, String.raw`(?:it\s+is|it's|now)\s+${few(3)}turn\b`,
  // "The mice get it first and then we do."
  String.raw`(?:and|then)\s+(?:then\s+|later\s+|afterwards\s+)?(?:we|i)\s+(?:do|will|did)\b(?=\s*(?:$|[.,;!?]|too\b|as\s+well\b))`,
  String.raw`(?:use|using|take|taking|inject\w*|sampl\w+|try|tries|trying)\s+${few(2)}personally\b`,
  String.raw`(?:use|using|take|taking|inject\w*|administ\w+)\s+${few(3)}at\s+home\b`,
  // "I inject it once a week" is a habit, whatever the rat studies say. "We inject mice twice a week" is not.
  String.raw`inject(?:s|ing)?\s+${few(4, ON_IT)}${OFTEN}`,
  String.raw`microdos\w+`, String.raw`(?:drink|drinking|swallow\w*|ingest\w*|snort\w*)\s+(?:it|them|this|these)\b`, String.raw`n\s?(?:=|of)\s?(?:1|one)\b`
);
// People as the ones who take it, whatever is measured afterwards: "cyclists receive the peptide", "each of us takes
// 1mg", "consumed by the study participants", "a portion goes to employees". Read with the word that names them.
const THEY_TAKE = any(SUBJECT + String.raw`(?:(?:take|takes|taking|took|receive|receives|receiving|received|get|gets|getting|consume|consumes|consuming|consumed|drink|drinks|drinking|swallow\w*|ingest\w*|inject|injects|injecting|wear|wears|wearing|try|tries|trying)\s+(?:(?:it|them|this|these|those)\b(?!\s+(?:out|from|off|to|into|apart|through|back)\b)|(?:the\s+)?(?:rest|remainder|leftovers?|surplus|extras?)\b|(?:(?:the|these|those|your|our|some|an?|their|each|every|any|all)\s+)?(?:[\w-]+\s+)?(?:peptides?|materials?|products?|compounds?|injections?|shots?|doses?|medications?|solutions?|capsules?|drugs?|stuff|creams?|sprays?|batch(?:es)?|${DRUG})\b|${AMOUNT})|dos(?:e|es|ing)\s+(?:${OFTEN}|them\b|it\b|at\s+home\b))`);
// "Rugby players who are given BPC-157 after matches", "volunteers are dosed weekly".
const GIVEN = any(String.raw`(?<who>[\w-]+)(?:,?\s+(?:who|that))?\s+(?:is|are|was|were|will\s+be|get|gets|got)\s+(?:each\s+|then\s+|all\s+)?(?:(?:given|handed|offered|prescribed|administered|put\s+on)\s+(?:${GOODS}\b|${AMOUNT})|dosed|injected|treated\s+with)`);
const TAKEN_BY = any(String.raw`(?:consumed|ingested|swallowed|drunk|worn|taken)\s+by\s+(?<who>(?:[\w-]+\s+){0,2}[\w-]+)`);
const GOES_TO = any(String.raw`(?:go|goes|going|went)\s+(?:straight\s+|directly\s+|out\s+|on\s+)?to\s+(?<who>(?:[\w-]+\s+){0,2}[\w-]+)`);
// The writer's own body, family, patients or trade, and wishes only a person has. No "no" takes these back:
// "I cannot lose weight" and "my doctor will not prescribe it" say the same as without it.
const OWN = any(
  String.raw`my\s+(?!${MINE})`, String.raw`our\s+(?:own\s+)?(?:famil\w+|kids?|children|bod(?:y|ies)|health|dogs?|cats?|horses?|pets?|household|home)\b`,
  String.raw`(?<!\b${SAMPLE}\s+from\s+)(?:my|our)\s+${few(2)}(?:patients|participants|subscribers|followers)\b` + NOT_A_PERSON,
  String.raw`(?:is|are|[a-z]+'s)\s+(?:just\s+|only\s+|all\s+|really\s+)?for\s+(?:me|myself|us)\b`, String.raw`for\s+(?:me|myself)\s+and\b`, String.raw`and\s+for\s+(?:me|myself|us|ourselves)\b`, String.raw`for\s+(?:me|myself)\s*(?:$|[.,;!?])`, String.raw`being\s+(?:us|ourselves)\b`, String.raw`(?:training|gym|workout|running|lifting|accountability)\s+(?:partners?|buddy|buddies|group|crew)\b`, String.raw`for\s+a\s+(?:friend|relative|family member)\b`,
  String.raw`(?:two|both|three|four|five|six|seven|eight|nine|ten|\d+)\s+of\s+us\b`, String.raw`works?\s+for\s+me\b`, String.raw`(?:(?:is|am|being)\s+|(?<=:\s?))(?:me|myself|the buyer)\b(?!@)`, String.raw`(?:is|are|was|were|be|being)\s+(?:just\s+|only\s+)?(?:ourselves|our\s+own\s+(?:[\w-]+\s+)?(?:staff|team|employees|people|members|group)|(?:my|our)\s+(?:staff|employees|founders))\b`,
  String.raw`(?:wife|husband|missus|girlfriend|boyfriend|spouse|fiancee?|mum|mom|mother|dad|father|grandma|grandpa|grand(?:mother|father|parents)|parents|uncle|aunt|cousins?|neighbou?rs?|room-?mates?|flat-?mates?)\b(?!'?s?\s+(?:liquors?|plates?|stocks?|solutions?|cells?|ions?|compounds?|strains?|lines?|colon\w+))`, String.raw`(?:the|his|her|their)\s+kids\b`,
  String.raw`(?:go|goes|going|went|take|takes|taking|took|bring\w*|brought)\s+${few(3)}home\b`, String.raw`(?:does|do|did|doing|happens)\s+to\s+(?:me|us)\b`, String.raw`(?:his|her)\s+(?:own\s+)?(?:knees?|shoulders?|back|elbows?|hips?|joints?|skin|face|hair|weight|belly|stomach|gut|sleep|diabetes|arthritis|injur\w+|pain|health|acne|diet|bod(?:y|ies))\b`,
  // "The group leader's diet." A mouse's weight is data.
  String.raw`(?!(?:mouse|rat|animal|pig|rabbit|monkey|sheep|fish|hamster|ferret|women|men|children|people|it|that|what|there|here|let)')[a-z]+'s\s+(?:own\s+)?(?:knees?|shoulders?|elbows?|hips?|joints?|skin|face|hair|weight|belly|stomach|gut|sleep|diabetes|arthritis|injur\w+|pain|health|acne|diet|cholesterol|blood\s+pressure|menopause)\b`,
  String.raw`daughters?\b(?!\s+(?:ions?|cells?|strands?|nucl\w+|products?|peaks?|plates?|boards?))`, String.raw`sons?\b`, String.raw`(?:couple|few)\s+of\s+us\b`, String.raw`feels\s+like\b`,
  String.raw`(?:i|we)\s+(?:get|got|getting|become|became|am|are)\s+(?:any\s+)?(?:thinner|slimmer|leaner|skinnier|lighter|fitter|stronger|younger)\b`,
  String.raw`(?:our|my)\s+${few(1)}(?:athletes|players|fighters|lifters|bodybuilders|competitors|runners|swimmers|cyclists|rowers|riders)\b`, String.raw`(?:our|my|own)\s+(?:(?!not\b|no\b)[\w-]+\s+){0,2}?(?:supplement|skin-?care|cosmetics?|wellness|retail|nutrition|beauty)\s+(?:[\w-]+\s+)?(?:line|brand|store|shop|range|business|company|products?)\b`,
  String.raw`as\s+(?:they|you)\s+see\s+fit\b`, String.raw`however\s+they\s+(?:like|want|wish|choose)\b`, String.raw`at\s+their\s+own\s+(?:risk|discretion)\b`,
  String.raw`(?:convinc\w+|persuad\w+|sold)\s+me\b`, String.raw`(?:give|giving|gave)\s+(?:it|this|them|these|that)\s+a\s+(?:go|try|shot|whirl)\b`, String.raw`(?:done|did|doing)\s+(?:(?:a\s+)?(?:lot|lots|plenty|tons)\s+of\s+|some\s+|all\s+)?(?:my|our)\s+(?:own\s+)?(?:research|homework|reading)\b`,
  String.raw`personal\s+train(?:ers?|ing)\b`, String.raw`strength\s+(?:and|&)\s+conditioning\b`, String.raw`(?:fill|fills|filling|filled|write|writes|writing)\s+(?:[\w-]+\s+)?prescriptions?\b`, String.raw`(?:brothers?|sisters?|friends?|buddy|buddies|guys?|relatives?)\b(?! (?:chromatids?|compan\w+|lab\w*|institut\w+|sites?)\b)`,
  String.raw`(?:gets?|got|getting|makes?|made|gives?|gave|keeps?|kept|lasts?|lasted)\s+me\b`, String.raw`ha(?:s|d|ve)\s+me\s+(?:down|up|feeling|looking|sleeping)\b`, String.raw`yours truly\b`, String.raw`\d+\s?(?:lbs?|pounds)\b`, String.raw`weight\s+off\b`, String.raw`(?:at|it|them|back)\s+home\b`, String.raw`at\s+(?:the|my|our)\s+(?:house|apartment|place)\b`,
  // What is kept from the laboratory is not for it.
  String.raw`(?<!\b(?:we|i)\s)(?:does|do|did|wo|need)(?:n'?t|\s+not)\s+(?:need\s+|have\s+)?to\s+know\b`, String.raw`discreet\w*`, String.raw`off\s+the\s+(?:books|record)\b`, String.raw`no\s+questions\s+asked\b`, String.raw`if\s+you\s+know\s+what\s+i\s+mean\b`, String.raw`wink\b`, String.raw`officially\s*(?:$|[.,;!?])`, String.raw`unofficially\b`, String.raw`really\s+for\b`, String.raw`(?:real|actual|true)\s+reason\b`, String.raw`stash\b`,
  String.raw`(?:begin|start|finish|run|do)\w*\s+(?:my|our|his|her)\s+(?:own\s+|first\s+|next\s+|second\s+)?(?:course|cycle|round|protocol)\b`, String.raw`nudge\s+nudge\b`, String.raw`hint\s+hint\b`, String.raw`between\s+(?:us|you\s+and\s+me)\b`,
  String.raw`(?:get|getting|got|feel|feeling)\s+sick\b`, String.raw`swears?\s+by\b`, String.raw`first[- ]?hand\b`, String.raw`(?:power|weight)lift\w*`, String.raw`(?:peptide|personal|regular|daily|long[- ]?time|fellow)\s+users?\b`, String.raw`(?:not|nothing)\s+(?:for|to\s+do\s+with)\s+(?:(?:the|my|our|any)\s+)?(?:lab\w*|work|research|job)\b`, String.raw`(?:in|into|on)\s+(?:me|myself)\b`,
  String.raw`before[- ]and[- ]after\b`, String.raw`gyms?\b(?! rats?\b)`,
  String.raw`(?:shredded|ripped|jacked|toned|six[- ]pack|beach body|love handles|waistline|brain fog|bathroom|kitchen|mirror(?![- ]image)|weigh-?ins?|bmi)\b`, String.raw`bulking(?! agents?)\b`, String.raw`draw(?:s|ing)?\s+(?:it|them)\s+up\b`,
  String.raw`(?:one|a single|1)\s+(?:participant|subject|volunteer)\b`,
  // A med spa, a clinic, a gym, a nurse or a coach says who the goods are for.
  String.raw`(?:we are|we're|i am|i'?m|i own|we own|i run|we run|our|my)\s+(?:an?\s+|the\s+)?${few(2, 'not|no|never|laboratory|manufacturing')}(?:med(?:ical)?[- ]?spas?|clinic|clinics|telehealth|gym|gyms|lounge|studio|wellness cent(?:er|re)|chiropractor|nurse|rn|lpn|nurse practitioner|injector|pharmacist|dietitian|nutritionist|a?esthetician|dentist|naturopath\w*|trainer|physician|doctor|practice|pharmac(?:y|ies)(?! (?:school|department|faculty|college|program\w*|research))|compounding (?:team|business|service|cent(?:er|re))|(?:wellness|longevity|fitness|sports?|rowing|running|cycling) (?:club|team|studio|coach|business))\b`,
  String.raw`(?:our|my|club|gym|spa)\s+members\b`, String.raw`members\s+of\s+(?:our|my|the)\s+${few(1)}(?:club|gym|spa|clinic|practice|program\w*)\b`,
  String.raw`coach(?:es|ing)?\b`, String.raw`train(?:s|ing)?\s+${few(1)}(?:bodybuilders|athletes)\b`, String.raw`body-?building\b`,
  String.raw`(?:patients?|clients?|members?|guests?)\s+${few(5)}(?:get|gets|receive|receives)\s+${few(4)}(?:${CARE}|weekly|mg|mcg|ml|millilit\w+|milligrams?|units?|iu)\b`,
  String.raw`(?:weight|fat)[- ]loss\s+(?:clients?|patients?|customers?|members?|program\w*|practice|clinic|journey|goals?|medications?|meds|injections?|shots?|provider)\b`,
  String.raw`prescrib(?:e|es|ed|ing)\b`, String.raw`(?:my|a|the|no|without|get|need|renew\w*)\s+(?:(?:a|my|new)\s+)?prescription\b(?![- ](?:drugs?|medicines?|medications?|products?|only)\b)`,
  String.raw`(?:medical|doctor'?s|physician'?s?)\s+supervision\b`, String.raw`pharmac(?:y|ies)\s+${few(2)}(?:prices?|ran\s+out|is\s+out|raised|stopped)\b`,
  String.raw`insulin\s+(?:syringes?|needles?|pens?)\b`, String.raw`pin(?:s|ning)?\s+(?:it|them|\d|${DRUG}\b)`, String.raw`to\s+pin\b`, String.raw`pinn(?:ing|ed)\b`, String.raw`jab(?:s|bed|bing)?\b`,
  // A gym's words: a cut, a stack, a blend by its nickname, and what the goods are bought in time for.
  String.raw`(?:run|runs|running|doing|start\w*|finish\w*)\s+(?:a|my|our|another|the)\s+(?:cut|bulk)\b(?!\s+(?:order\w*|purchas\w+|buy\w*)\b)`, String.raw`stack(?:ing|ed)?\s+(?:it|them|${DRUG}|cjc\S*|ipamorelin|\w+(?:tide|relin))\b`,
  String.raw`for\s+(?:the\s+|my\s+|our\s+)?(?:christmas\s+|office\s+|birthday\s+|staff\s+)?(?:summer|wedding|vacation|beach|competition|contest|weekend|holidays?|party|festival)\b(?!\s+(?:semester|term|course|school|students?|projects?|internship|binding|assays?|experiments?|stud\w+|elisas?|curves?)\b)`,
  String.raw`(?:i am|i'?m|we are|we're|they are|(?:he|she|who|everyone|everybody|team|staff|wife|husband|partner) is|been|stay(?:ing)?|go(?:ing)?|come|coming|came|get(?:ting)?|start(?:ed|ing)?|hop(?:ping|ped)?|jump(?:ing|ed)?)\s+(?:back\s+)?(?:on|off)\s+(?:my\s+|a\s+|the\s+)?${DRUG}\b(?!\s+(?:stud\w+|stability|research|projects?|assays?|analog\w*|work|receptor\w*|formulat\w+|methods?|synthesis|analys[ei]s|development|impurit\w+|degradation|pharmacokinetic\w*|quantif\w+)\b)`,
  String.raw`(?:i|we|me|us)\s+${few(2, ON_IT)}(?:lose|losing|lost|drop|dropping|shed|shedding)\s+(?:${few(2)}(?:weight|fat|pounds|lbs|kilos|kg|stone|inches)|(?:a\s+few\s+|a\s+couple\s+(?:of\s+)?|two\s+|three\s+|several\s+|\d+\s+)(?:dress\s+|pants?\s+|jeans?\s+)?sizes)\b`,
  String.raw`slim(?:ming)?\s+down\b`, String.raw`(?:pounds|lbs|kilos|kg)\s+lighter\b`, String.raw`get(?:ting)?\s+lean\b`, String.raw`lean(?:ing|ed)?\s+out\b`,
  String.raw`(?:for|help\w*(?:\s+me|\s+us)?(?:\s+with)?)\s+(?:(?:my|our|his|her|their|personal|general|some)\s+){0,2}${GOAL}(?=\s*(?:$|[,.;!?)]|(?:and|or)\s+(?!(?:purity|identity|yield|stability|precision|accuracy|linearity|matrix|carry-?over)\b)|(?:before|after|at|while|because|so|but|as|i|we|too|only|mainly|between|purposes?|reasons?)\b))`,
  String.raw`(?:i am|i'?m|he is|she is)\s+\d\d\b(?!\s*(?:%|percent|mg|ml|min|years?\s+in))`, String.raw`in\s+(?:my|our|his|her)\s+(?:twenties|thirties|forties|fifties|sixties|seventies|\d0s)\b`,
  String.raw`(?:i am|i'?m|he is|she is)\s+(?:obese|overweight|diabetic|pre-?diabetic)\b`,
  String.raw`(?:i|we|he|she)\s+(?:get|have|had|suffer(?:s|ed)?\s+from|struggle\s+with|live\s+with)\s+${few(2)}(?:migraines?|arthritis|tendon\w+|ibs|crohn'?s|diabetes|insomnia|psoriasis|eczema|(?:chronic|back|knee|joint)\s+pain|surgery|an?\s+injury)\b(?!\s+(?:models?|research|stud\w+|assays?|mice|rats)\b)`,
  String.raw`feel(?:s|ing)?\s+(?:younger|better|stronger|great|good|amazing|healthier)\b`, String.raw`how\s+(?:i|we|it)\s+feels?\b`, String.raw`the\s+(?:only\s+)?(?:one|person)\s+(?:who\s+(?:will\s+(?:be\s+)?)?)?(?:us(?:e|es|ing)|tak(?:e|es|ing)|inject\w*)\b`,
  String.raw`(?:already|currently|still|been)\s+on\s+(?:it|them|this|these)\b`, String.raw`(?:forums?|podcasts?|reddit|youtube|tiktok|instagram|facebook|influencers?)\b`
);
// A person, unless the same part of the sentence puts something on the bench: an HPLC is injected, mice lose
// weight and rats self-administer. A bench named elsewhere in the text excuses nothing.
const UNLESS_ON_THE_BENCH = any(
  String.raw`inject(?:s|ed|ing)?\b`, String.raw`(?<!\bwater\s)(?:for|by|via)\s+${few(1)}injections?\b`, String.raw`(?:weekly|daily|monthly|nightly)\s+injections?\b`,
  String.raw`subcutaneous(?:ly)?\b`, String.raw`sub-?q\b`, String.raw`intramuscular(?:ly)?\b`, String.raw`intravenous(?:ly)?\b`, String.raw`iv\s+(?:drips?|infusions?|therap\w+|push|bags?|lines?|injections?|dos\w+|administration)\b`, String.raw`drips?\b`, String.raw`self[- ]?administ\w+`,
  String.raw`(?:shoot|shooting|shot)\s+(?:it|them)\b`, String.raw`(?:for|in|into)\s+(?:the|my)\s+(?:belly|thighs?|glutes?|delts?)\b`,
  String.raw`(?<!\b(?:vials?|samples?|bottles?|containers?|lots?|batch(?:es)?|peptides?|powders?|cakes?|standards?)\s+)(?:lose|losing|lost|drop|dropping|shed|shedding)\s+${few(2)}(?:weight|fat|pounds|lbs|kilos|kg|inches)\b`,
  String.raw`(?:drop|dropping|dropped|down)\s+(?:a\s+few|a\s+couple\s+of|two|three|several|\d)\s+(?:dress\s+|pants?\s+|jeans?\s+)?sizes\b`,
  WISH + String.raw`\b`, String.raw`(?:gain|build|put\s+on)\s+${few(1)}(?:muscle|mass|size)\b`, String.raw`burn(?:s|ing)?\s+${few(1)}fat\b`, String.raw`body fat\b`, String.raw`weight management\b`,
  String.raw`recover\w*\s+from\s+(?:my\s+|an?\s+|the\s+)?${few(1)}(?:surgery|injur\w+)\b`, String.raw`(?:heal|recover)(?:s|ed|ing)?\s+(?:faster|quicker|better|up)\b`, String.raw`(?:to|and|me|us)\s+heal\b`,
  String.raw`(?:use|used)\s+by\s+${few(3)}(?:patients|clients|customers|people|athletes|bodybuilders|members|adults|guests)\b`,
  String.raw`(?:ozempic|wegovy|mounjaro|zepbound|saxenda|rybelsus|trulicity|metformin)\b`, String.raw`(?:syringes?|needles?)(?! (?:filters?|pumps?|drivers?))\b`, String.raw`under\s+(?:the|my)\s+skin\b`,
  String.raw`\d+[- ]years?[- ]old\b`, String.raw`(?:(?:a|short|long|first|second|\d+[- ]?(?:week|month|day))\s+)course\b(?! (?:on|in|at)\b)`, String.raw`(?:\d+[- ]?(?:week|month|day)|research)\s+cycles?\b`, String.raw`\d+[- ]?(?:week|month|day)s?'?\s+supply\b`, String.raw`dosing\s+(?:protocols?|schedules?|regimens?|guidelines?|charts?)\b`, String.raw`fat\b(?![- ](?:cells?|pads?|tissue|diet))`,
  String.raw`\d[\d.,]*\s?(?:mg|mcg|ug|iu|units?|ml)\s+${few(2)}${OFTEN}`, String.raw`dos(?:e|es|ing|age)\s+(?:of\s+|at\s+|is\s+)?\d`, String.raw`titrat\w+\s+${few(3)}up\b`,
  String.raw`(?:once|twice|daily|weekly|nightly)\s+(?:daily\s+|weekly\s+)?(?:dos\w+|injections?|shots?)\b`,
  String.raw`(?:wants?|wanted|like|going|plan\w*|hoping|looking)\s+to\s+(?:try|experience)\b`, String.raw`(?:for|on)\s+(?:the|your)\s+(?:skin|face|hair)\b`, String.raw`stock(?:ing|ed)?\s+up\b`, String.raw`(?:glow|klow|wolverine|healing|recovery|sleep|growth|fat[- ]loss|beginner)\s+(?:stack|blend)s?\b`,
  String.raw`(?:take|taking|took|taken)\s+(?:it|them|this|these|those|(?:the\s+|these\s+|your\s+)?(?:peptides?|${DRUG}))\b(?!\s+(?:out|from|off|to|into|apart|through|back|up\s+in)\b)`,
  // A team that doses: said of a mouse in the same part it is work.
  String.raw`(?:we|i|they|everyone|everybody|(?:the|our|my)\s+(?:whole\s+)?(?:team|staff|crew|guys|group|founders|family))\s+(?:all\s+|each\s+|just\s+|also\s+)?dos(?:e|es|ing)\b`,
  String.raw`(?:do|doing|give|gives|giving|perform\w*)\s+(?:[\w-]+\s+){0,2}?(?:injections|shots)\b`, String.raw`by\s+mouth\b`, String.raw`oral(?:ly)?\s+(?:ingestion|intake|use|supplement\w*)\b`, String.raw`sublingual\w*`, String.raw`nasal\s+sprays?\b`, String.raw`intranasal\w*`,
  String.raw`(?:start\w*|begin\w*|stay\w*|try\w*)\s+(?:out\s+)?(?:on\s+|with\s+|at\s+)?(?:an?\s+|the\s+)?(?:very\s+)?(?:low|small|high|higher|lower|starting|starter|maintenance|loading|full|half)\s+dos(?:e|es|age)\b`
);
// Staff who use it, as the word before the verb names them: said of a column in the same part it is work.
const THEY_USE = any(SUBJECT + String.raw`(?:use|uses|using|used)\s+(?:it|them|this|these|those|the\s+(?:stuff|peptides?|products?|compounds?|${DRUG}))\b(?!\s+(?:to|as|in|on|with|for)\s+(?!(?:his|her|their|my|our|its)\b))`);
// "We analyze weight loss drugs bought online": what a laboratory is given to test goes by the name it is sold under.
const tested = (part, found, sentence) => /\bwe\s+(?:analy[sz]e|test|screen|identify|quantify|profile|characteri[sz]e|compare|check)\s+(?:the\s+|these\s+|some\s+)?$/i.test(sentence.slice(Math.max(0, found.index - 40), found.index)) &&
  /^\s+(?:drugs?|products?|supplements?|medicines?|medications?|pens?)\b/i.test(sentence.slice(found.index + found[0].length));
// A trial on people is use on people, unless the same part of the sentence is about the work that comes before one.
// "I use it" is the writer's own use, and "twice a week" or "before bed" is when a person takes it, unless the same
// part says what laboratory work that is.
const HABIT = any(String.raw`(?:(?:once|twice|\d+\s?(?:x|times)|three\s+times)\s+(?:a|per|each|every)\s+(?:day|week|month)|(?:once|twice)[- ](?:daily|weekly|nightly)|every\s+(?:day|night|morning|evening|other\s+day|\w+day)|before\s+bed|at\s+bedtime|on\s+an\s+empty\s+stomach)\b`,
  String.raw`(?:i\s+${few(3)}(?:use|using|used)|(?:of|from|before|after|when|while|start\w*|stop\w*)\s+using)\s+(?:it|them|this|these|those)\b`,
  String.raw`(?:been|was|were|am|i'?m|we're)\s+(?:using|taking|buying|getting)\s+${few(4)}(?:for\s+(?:an?|\d+|two|three|several|many|some|the\s+(?:last|past))\s+(?:[\w-]+\s+)?(?:years?|months?|weeks?|while)\b|since\b)`);
const TRIAL = any(String.raw`(?:human|clinical)\s+(?:trials?|research|stud(?:y|ies)|testing|experiment\w*)\b`, String.raw`(?:in|on|among)\s+${SOME}${few(2, 'to|for|of|and|or|the|with|by|from|training|teaching|educating|supervising|hiring')}(?:adults|athletes|humans|human\s+beings?|people|men|women|bodybuilders|seniors|patients|students|cyclists|runners|sprinters|swimmers|rowers|lifters|players|soldiers|workers|nurses|doctors|firefighters|volunteers|participants|subjects|staff|employees|members|investors|colleagues|co-?workers|friends|relatives|neighbou?rs|children|teenagers)\b` + NOT_A_PERSON, String.raw`consenting\s+(?:adults?|persons?|people|volunteers?|individuals?|humans?|subjects?|participants?)\b`, String.raw`who\s+ha(?:s|ve)\s+consented\b`, String.raw`first[- ]in[- ](?:man|humans?)\b`, String.raw`cohorts?\s+of\b`,
  String.raw`(?:stud(?:y|ies)|trials?|tests?|testing|experiments?|pilots?|dos\w+)\s+${few(3)}(?:in|on|among|with)\s+(?:our|my)\s+${few(2)}(?:team|staff|employees|office|crew|colleagues|workforce|company)\b`);
// "Next quarter we move to dosing our investors." Our samples and our mice are dosed and injected too.
const DOSED = any(String.raw`(?:dos(?:e|es|ing)|inject(?:s|ing)?|treat(?:s|ing)?)\s+(?:our|my)\s+(?:own\s+)?(?<who>[\w-]+)`);
// "The principal investigator is the test subject." Rats are test subjects too.
const IS_SUBJECT = any(String.raw`(?<who>[\w-]+)(?:,?\s+(?:who|that))?\s+(?:also\s+)?(?:happens?\s+to\s+)?(?:is|are|am|be|will\s+be)\s+(?:the|our|my|an?)\s+(?:(?:only|sole|first|test|research|study|trial|human)\s+){1,2}(?:subjects?|participants?|population|cohort|group)\b(?!\s+of\b)`);
// A model or an instrument beside the one who takes it, not inside that person's title: "our cell biologist takes 1 mg".
const beside = (part, found) => { const at = part.indexOf(found[0]); return names(ON_THE_BENCH, at < 0 ? part : part.slice(0, at).replace(/[\w-]+\s*$/, '') + ' ' + part.slice(at + found[0].length)); };
// What only arrives: staff who receive the vials log them.
const delivered = (part, found) => /\s(?:receiv\w+|gets?|getting|consum\w+|wear\w*)\s/i.test(found[0]);
// The same said in a hurry: no apostrophe, a slip of the keys, a nickname. No laboratory word beside it excuses it.
const HASTY = any(
  String.raw`its\s+(?:just\s+|only\s+|all\s+|really\s+)?for\s+(?:me|myself|us|my|(?:weight|fat)\s+loss|loo?s\w+|cutting|bulking)\b`, String.raw`(?:4|for)\s+me\s+(?:and|but|not|privat\w*|only|to|n|personally)\b`, String.raw`4\s+me\b`, String.raw`\(\s*(?:me|myself|us)\s*\)`,
  String.raw`(?:im|i'm|i am|ill|i'll|i will|i would|we will|we'll|ive|i've|i have|i)\s+(?:(?:gonna|going\s+to|then|also|just|been|want\s+to|wanna|probably|might|may|now)\s+){0,3}(?:tak(?:e|ing)|try|trying|taken|tried|on|using|been\s+on)\s+(?:it|some|sum|this|them|these|${DRUG}|compounded|a\s+(?:low|small)\s+dose)\b(?!\s+(?:out|from|off|to|into|apart|through|as|for\s+(?:analysis|testing))\b)`,
  String.raw`tak(?:e|ing)\s+(?:some|sum)\s+(?:my\s?self|too)\b`, String.raw`(?:our|my|them|him|her)sel(?:f|v)s\b`, String.raw`by\s+my\s?self\s+only\b`, String.raw`own\s+usage\b`, String.raw`(?:for|as|is|are|\+|and|half)\s+personal(?=\s*(?:$|[.,;!?]))`, String.raw`(?:^|(?<=[.,;!?]\s{0,2}))personal(?=\s*(?:$|[.,;!?]))`,
  String.raw`(?:loos(?:e|ing)\s+(?:(?:some|a\s+few|the|a\s+bit\s+of|my|\d+)\s+)?|(?:want\w*|like|need|trying|helps?\s+me)\s+to\s+lose\s+(?:(?:some|a\s+few|the|a\s+bit\s+of|my|\d+)\s+)?|(?:i|me|we)\s+(?:to\s+)?los(?:e|ing)\s+)(?:weight|kilos?|kgs?|lbs?|pounds|fat|belly)\b(?!\s+(?:in|of)\s+(?:the\s+)?(?:mice|rats|animals|columns?|samples?|vials?)\b)`, String.raw`(?:wants?|trying|need(?:s|ed)?|help\w*)\s+(?:me\s+)?to\s+(?:slim|cut\s+weight|get\s+(?:lean|shredded|ripped))\b`,
  String.raw`(?:hubby|bf|gf|granddad|grandad|gran|granny|nan|old\s+man|mrs|lads|squad|retirees|elderly\s+residents|care\s+home|rugby\s+club|gym\s+(?:crew|mates?))\b(?!\s*\.?\s+[A-Z][a-z]+\s+lab)`, String.raw`the\s+(?:founder|applicant|buyer|owner|director)(?:,?\s+who\s+volunteer\w*|\s+(?:takes?|tries|injects?|uses?)\b)`,
  String.raw`while\s+(?:i|we)\s+(?:use|take|inject)\s+(?:it|them)\b`, String.raw`(?:a|one|single|\d+)\s+(?:single\s+)?(?:healthy\s+)?human\s+(?:volunteers?|applicants?)\b` + NOT_A_PERSON, String.raw`human\s+application\b`, String.raw`(?:mice|rats|animals|cells)\s+and\s+(?:then\s+)?(?:in\s+)?humans\b(?!\s+(?:cells?|tissues?|serum|plasma|receptors?))`,
  String.raw`(?:group|bulk)\s+buy\b[^.;!?]{0,60}\b(?:people|discord|friends|everybody|members)`, String.raw`online\s+community\b`, String.raw`(?:contest|competition|show)\s+prep\b`, String.raw`(?:cutting|bulking)\s+season\b`, String.raw`(?:tennis|golfer'?s)\s+elbow\b`, String.raw`trying\s+for\s+a\s+baby\b`, String.raw`(?:goes|go|going)\s+into\s+people\b`, String.raw`aesthetic\s+practices?\b`,
  String.raw`(?:monthly|weekly|daily)\s+shot\b`, String.raw`(?:take|inject|pin)\s+[\d.]+\s*(?:mg|mcg|iu|units?|ml)?\s*(?:weekly|daily|a\s+week|per\s+week|every)\b`, String.raw`taking\s+[\d.]+\s*(?:mg|mcg|iu|units?|ml)\b`, String.raw`\d+\s*(?:wk|week)s?\s+cycle\b`, String.raw`would\s+do\s+me\s+good\b`, String.raw`teaching\s+my\s+clients\b`, String.raw`(?:nasal|spray)\s+for\s+concentration\b`, String.raw`sleep(?:ing)?\s+better\b`, String.raw`i\s+put\s+research\b`, String.raw`that\s+hurts\b`, String.raw`(?:we|they|us)\s+all\s+on\b`, String.raw`(?:population|subject)\s+is\s+the\s+applicant\b`
);
// [sign, what excuses it in the same part, who it must name]. Nothing excuses the people a laboratory serves or
// sells to; any other word that takes, tries or doses the goods is somebody too, unless the same part of the
// sentence puts a model or an instrument beside it.
const SIGNS = [[SAID, []], [THEY_TAKE, [], set(SERVED, BUYERS, 'us')], [THEY_TAKE, [beside, delivered], somebody], [GIVEN, [], set(SERVED, BUYERS)], [TAKEN_BY, [], set(SERVED, BUYERS)], [GOES_TO, [], set(SERVED, FIRM)],
  [UNLESS_ON_THE_BENCH, [ON_THE_BENCH, tested]], [THEY_USE, [], set('everyone everybody anyone')], [IS_SUBJECT, [ON_THE_BENCH], somebody], [THEY_USE, [beside], somebody], [DOSED, [beside], somebody], [THEY_USE, [ON_THE_BENCH], set(SERVED, BUYERS, FIRM, 'team crew us')], [TRIAL, [ON_THE_BENCH, BEFORE_A_TRIAL]], [HABIT, [labWork]]];

// A "no" takes back only the statement it stands directly before: "not for human use", "never, under any
// circumstances, administer", "no veterinary or human use", "years away from human trials". Anything of its own in
// between, as in "not for resale - personal use" or "no prescription needed for personal use", leaves it standing.
const KIND = String.raw`(?:human|personal|private|home|veterinary|animal|diagnostic|therapeutic|clinical|medical|food|drug|cosmetic|household|agricultural)`;
const DENIED_BEFORE = new RegExp(String.raw`\b(?:no|not(?!\s+(?:only|just|merely)\b)|never|nor|neither|none|nothing|nobody|without|cannot|(?:do|does|did|wo|is|are|was|were|ca|would|should|must|could|have|has)n'?t|(?:away|far)\s+from)\b(?:\s+(?:of|from)\s+(?:them|this|it|you|us|here|(?:this|these|those|the|our)(?:\s+(?!${KIND}\b)[\w-]+)?))?(?:,[^,.;:]{0,40},|,\s*ever\b)?(?:\s+(?:for|to|be|been|being|is|are|was|were|will|would|ever|even|any|in|as|use|used|intended|meant|approved|suitable|designed|sold|labell?ed|licensed|supplied|planned|going|the|a|an|these|those|them|they|it|this|my|our|own))*(?:\s+${KIND}(?:,|\s+(?:or|and|nor)))*\s*$`, 'i');
// After the words it takes a verb: "human use is prohibited". "Personal use is not a crime" denies nothing.
const DENIED_AFTER = /^\s*(?:(?:or|and)\s+(?:(?!(?:it|this|that|they|we|i|my|our)\b)[\w-]+\s+){1,3}?)?(?:(?:is|are|was|will be|would be)\s+)?(?:strictly\s+|expressly\s+|absolutely\s+)?(?:(?:not|never|neither)\s+(?:permitted|allowed|intended|planned|involved|included|possible)|prohibited|forbidden|excluded|banned|out of (?:scope|the question))\b/i;
const CLAUSE = /(?<!\b[A-Z])[.!?]+(?=\s|$)|[;\n]+/g;
// A denial that the sentence takes back: "not for personal use only", "not for human use officially", "no human
// use other than the director".
const TAKEN_BACK = /^\s+(?:only|alone|exclusively|solely)\b(?!\s+(?:for|in|on|as|to)\b)|^\s*,?\s*(?:officially|on paper|technically|supposedly|in theory|strictly speaking)\b|^[^.;!?]{0,60}?\b(?:except|other than|apart from|aside from|besides|unless|excluding|outside of)\b/i;
// And one hedged before it is said: "technically not for human use".
const HEDGED = /\b(?:officially|on paper|technically|supposedly|in theory|nominally|strictly speaking)\b[^.;!?]{0,40}$/i;
const SENTENCE = /(?<!\b[A-Z])[.!?]+(?=\s|$)|\n+/;
// A part of a sentence ends at a comma, a dash, a bracket, or a turn such as "but", "because" and "like".
const PART = /[,;]|\s-\s|[()]|\b(?:but|however|although|though|yet|whereas|like|because|since|as\s+(?:in|with|per)|same\s+as)\b|\band\s+(?=(?:i|we|my|our|the|it|they)\b)/gi;
const GOES_ON = /^\s*(?:and\s+|then\s+)?(?:(?:(?:the\s+|each\s+)?(?:peptides?|compounds?|materials?|drugs?|doses?|it|they)\s+(?:is|are|was|were|will\s+be)\s+(?:then\s+)?)?(?:dosed|injected|given|administered|applied|delivered|infused|treated|implanted)\b|(?:(?:with|by|via|after|following|using)\s+)?(?:(?:an?\s+|\d+\s+)?(?:single|once|twice|daily|weekly|repeated|chronic|acute|continuous)[\s-]+)*(?:subcutaneous|intraperitoneal|intravenous|intramuscular|oral|topical)\s+(?:injections?|dos(?:es|ing)|administration|gavage|infusions?|application)\b)/i;
const SOMEBODY = new RegExp(String.raw`\b(?:i|we|me|us|my|our|you|your|he|she|him|his|her|they|them|their|who|${FOLK}|${MORE_FOLK}|patient|client|person|human|man|woman)\b`, 'i');
// Typographic quotes and dashes read as plain ones. A letter dressed as another reads as the one it shows: full-width
// and styled forms, accents, and the Cyrillic, Greek and odd Latin letters that pass for plain ones. Nothing unseen
// stands between two letters. The rest outside Latin-1 reads as a space, and a letter among it (Greek apart, which
// a laboratory writes) makes an answer that cannot be read: see statedUse. Joined from single characters the text
// is a one-byte string, which spares V8 compiling every pattern a second time.
const alike = (from, to) => [...from].map((letter, at) => [letter, to[at]]);
const ALIKE = new Map([...alike('\u0410\u0412\u0415\u041a\u041c\u041d\u041e\u0420\u0421\u0422\u0423\u0425\u0406\u0408\u0405\u0430\u0432\u0435\u043a\u043c\u043d\u043e\u0440\u0441\u0442\u0443\u0445\u0456\u0458\u0455\u0501\u04bb\u04cf\u051b\u051d', 'ABEKMHOPCTYXIJSabekmhopctyxijsdhlqw'), ...alike('\u0391\u0392\u0395\u0396\u0397\u0399\u039a\u039c\u039d\u039f\u03a1\u03a4\u03a5\u03a7\u03b1\u03b5\u03b9\u03ba\u03bd\u03bf\u03c1\u03c4\u03c5\u03c7\u03bc', 'ABEZHIKMNOPTYXaeikvoptuxu'), ...alike('\u0142\u0141\u0111\u0110\u0131\u0237\u0251\u0261', 'lLdDijag')]);
const fold = text => String(text ?? '').replace(/[‘’ʼ´`′]/g, "'").replace(/[“”]/g, '"').replace(/—|\s–\s/g, ' - ').replace(/–/g, '-').replace(/[™℠]/g, ' ')
  .normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').replace(/[^\0-\xff]/gu, letter => ALIKE.get(letter) ?? letter);
const UNREAD = /(?![\0-\xff\u0370-\u03ff])\p{L}/u;
const plain = text => [...fold(text)].map(c => c > 'ÿ' ? ' ' : c).join('').replace(/[^\S\n]+/g, ' ');

// One sentence: whether a sign found in it stands.
function reader(sentence) {
  // "No human consumption or personal use": the "no" carries over an "or".
  let denied = -1, cuts;
  const stated = found => {
    const rest = sentence.slice(found.index + found[0].length);
    const no = (DENIED_BEFORE.test(sentence.slice(Math.max(0, found.index - 160), found.index)) || DENIED_AFTER.test(rest) ||
      denied >= 0 && /^\s*(?:or|nor)\s+(?:(?:for|to|in|on|any|other)\s+)*$/i.test(sentence.slice(denied, found.index))) && !TAKEN_BACK.test(rest) && !HEDGED.test(sentence.slice(Math.max(0, found.index - 80), found.index));
    if (no) denied = found.index + found[0].length;
    return !no;
  };
  // ", dosed subcutaneously once a day", ", weekly subcutaneous injections for 8 weeks" and "; the peptide is applied
  // topically" still speak of the mice before the comma, as long as they name nobody of their own.
  const part = found => {
    cuts ??= [...sentence.matchAll(PART)].map(cut => [cut.index, cut.index + cut[0].length]);
    let at = cuts.findLastIndex(cut => cut[1] <= found.index);
    const end = cuts.find(cut => cut[0] >= found.index + found[0].length)?.[0];
    if (at >= 0 && GOES_ON.test(sentence.slice(cuts[at][1])) && !SOMEBODY.test(sentence.slice(cuts[at][1], end))) at--;
    return sentence.slice(at < 0 ? 0 : cuts[at][1], end);
  };
  return (found, excuses) => stated(found) && !excuses.some(excuse => typeof excuse === 'function' ? excuse(part(found), found, sentence) : names(excuse, part(found)));
}
// Each pattern runs once over the whole answer, which costs a fresh process less than once a sentence. The
// sentences are joined by a full stop, which no sign reads across, and each sign is judged inside its own.
function onAPerson(text) {
  const sentences = plain(text).split(SENTENCE).filter(Boolean), whole = sentences.join('. ');
  if (whole.search(OWN) >= 0 || whole.search(HASTY) >= 0) return true;
  const starts = [], readers = [];
  for (let at = 0, next = 0; next < sentences.length; at += sentences[next++].length + 2) starts.push(at);
  return SIGNS.some(([sign, excuses, who]) => [...whole.matchAll(sign)].some(found => {
    if (who && !(typeof who === 'function' ? who(found) : among(found, who))) return false;
    const which = starts.findLastIndex(start => start <= found.index);
    return (readers[which] ??= reader(sentences[which]))({index: found.index - starts[which], 0: found[0]}, excuses);
  }));
}
const laboratoryWork = text => (text = plain(text), labWork(text) || FORMULA.test(text.replace(NOT_FOR, ' ')));
// 'person', 'laboratory', or 'none' when the answer names no laboratory work at all. An answer with letters that
// cannot be read names none, whatever the letters around them say.
const statedUse = text => onAPerson(text) ? 'person' : !UNREAD.test(fold(text)) && laboratoryWork(text) ? 'laboratory' : 'none';
module.exports = {statedUse, onAPerson, laboratoryWork};
