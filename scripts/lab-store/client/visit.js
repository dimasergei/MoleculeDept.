// Shared by the measurement script and the lab account form.
export const choiceKey = 'lab-measure', sourceKey = 'lab-source';
const days = 30 * 864e5;
export function allowed() {
  if (navigator.globalPrivacyControl === true || navigator.doNotTrack === '1') return false;
  try {return localStorage.getItem(choiceKey) !== 'no';} catch {return true;}
}
// The ad or link that led to this visit, as one line for the application record.
export function visitSource() {
  try {
    const visit = JSON.parse(localStorage.getItem(sourceKey) || 'null');
    if (!allowed() || !visit || Date.now() - visit.at > days) {localStorage.removeItem(sourceKey); return '';}
    return [visit.source, visit.medium, visit.campaign, visit.click && 'click ' + visit.click, 'landed on ' + visit.page].filter(Boolean).join(' / ');
  } catch {return '';}
}
export const report = (name, data) => dispatchEvent(new CustomEvent('lab:event', {detail: {name, data}}));
