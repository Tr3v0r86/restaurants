const LIST = new URL('../restaurants.json', import.meta.url);

export async function loadRestaurants(fetchList = fetch) {
  const res = await fetchList(LIST, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`list request failed: ${res.status}`);
  const data = await res.json();
  const list = data?.restaurants;
  const valid =
    Array.isArray(list) &&
    list.every((r) => typeof r?.id === 'string' && typeof r.name === 'string' && typeof r.url === 'string');
  if (!valid) throw new Error('list has the wrong shape');
  return list;
}
