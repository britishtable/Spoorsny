import list from '../content/views.json';
import type { Content, View } from '../content/types';

export const content = list as Content;
export const regionLabel = (id: string) => content.regions.find((r) => r.id === id)?.label ?? id;

const got = new Map<string, Promise<View>>();
export function loadView(id: string): Promise<View> {
  let v = got.get(id);
  if (!v) {
    v = fetch(`${import.meta.env.BASE_URL}views/${id}.json`).then((r) => { if (!r.ok) throw new Error(`${r.status}`); return r.json() as Promise<View>; });
    v.catch(() => got.delete(id));
    got.set(id, v);
  }
  return v;
}
