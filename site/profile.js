// Player profile helpers shared by the player page and the Account form. Plain JavaScript, no build step.

export const POSITIONS = ['LW', 'C', 'RW', 'LD', 'RD', 'G'];
export const DAYS = [['MON', 'Monday'], ['TUE', 'Tuesday'], ['WED', 'Wednesday'], ['THU', 'Thursday'], ['FRI', 'Friday'], ['SAT', 'Saturday'], ['SUN', 'Sunday']];
export const SKILLS = ['Beginner', 'Intermediate', 'Advanced', 'Elite'];

/**
 * Preferred positions as shown on the site. LW+RW shows W, LW+C+RW shows F, LD+RD shows D, and all five
 * skater spots show Any. Anything that does not roll up is listed as picked. G is always listed on its own.
 */
export function positionLabel(positions = []) {
  const has = (p) => positions.includes(p);
  const out = [];
  if (has('LW') && has('C') && has('RW') && has('LD') && has('RD')) out.push('Any');
  else {
    if (has('LW') && has('C') && has('RW')) out.push('F');
    else if (has('LW') && has('RW')) out.push('W', ...(has('C') ? ['C'] : []));
    else out.push(...['LW', 'C', 'RW'].filter(has));
    if (has('LD') && has('RD')) out.push('D');
    else out.push(...['LD', 'RD'].filter(has));
  }
  if (has('G')) out.push('G');
  return out.join(', ');
}

export const dayName = (code) => (DAYS.find(([c]) => c === code) || [code, code])[1];
