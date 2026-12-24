import { ShopJourney } from './ShopJourney.ts';
import { OddJourney } from './OddJourney.ts';
export function journeys(h: unknown) {
  return { Shop: new ShopJourney(h, 'Shop'), Odd: new OddJourney(h, 'Odd') };
}
