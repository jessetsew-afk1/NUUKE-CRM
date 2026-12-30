/**
 * Which address a closer's meeting invite goes to. Some people work for both brands and have an
 * email at each, so the admin picks one (or types another) when giving out a meeting. The last
 * choice per closer and brand is remembered on this device and comes up first next time.
 */
import type { Profile } from '@/lib/types';
import type { Department } from './data';

const STORY = 'storyandhouse.us';
const NUUKE = 'nuuke.us';
/** People with an address at both brands (the part before the @ is the same). */
const BOTH = ['isaiah', 'skylar'];

type Closer = Pick<Profile, 'id' | 'email'>;
const brandOf = (dept: Department) => (dept === 'books' ? 'books' : 'nuuke');
const key = (c: Closer, dept: Department) => `closer-email:${c.id}:${brandOf(dept)}`;
const read = (k: string): string => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };

export const cleanEmail = (v: string) => v.trim().toLowerCase();
export const isEmail = (v: string) => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/.test(cleanEmail(v)) && cleanEmail(v).length <= 254;

/** Every address we know for this closer: profile, the other brand's, and any typed before. */
export function closerEmails(c: Closer, dept: Department): string[] {
  const own = cleanEmail(c.email ?? '');
  const [name, domain] = own.split('@');
  const list = [own];
  if (BOTH.includes(name) && (domain === NUUKE || domain === STORY)) list.push(`${name}@${NUUKE}`, `${name}@${STORY}`);
  list.push(read(key(c, dept)));
  const wanted = `@${dept === 'books' ? STORY : NUUKE}`;
  return [...new Set(list.filter(isEmail))].sort((a, b) => Number(b.endsWith(wanted)) - Number(a.endsWith(wanted)));
}

/** The address to start with: the last one chosen for this brand, else the one at this brand, else the profile's. */
export function defaultCloserEmail(c: Closer, dept: Department): string {
  const last = read(key(c, dept));
  return isEmail(last) ? last : closerEmails(c, dept)[0] ?? '';
}

export function rememberCloserEmail(c: Closer, dept: Department, email: string) {
  try { localStorage.setItem(key(c, dept), cleanEmail(email)); } catch { /* private window: just not remembered */ }
}
