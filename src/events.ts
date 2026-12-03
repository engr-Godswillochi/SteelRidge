import type { Face } from './combat';

// Something every phone in a match should see or hear. The phone running the match
// plays these as they happen and sends them to the others, who play them too.
// `to` limits an event to some pilots (by id); `not` leaves some out.
export type Sound =
  | 'coin' | 'buy' | 'item' | 'ammoAP' | 'ammoHE' | 'expire' | 'deny' | 'loaded' | 'drop' | 'engineStop'
  | 'power:reload' | 'power:shield' | 'power:repair' | 'power:speed' | 'power:scanner';

interface Targeted {
  to?: number[];
  not?: number[];
}

export type GameEvent = Targeted &
  (
    | { k: 'fire'; x: number; y: number; a: number; p: number; w?: number } // muzzle flash by pilot p; w = gun weight 0..1
    | { k: 'imp'; x: number; y: number; cr?: number; snd?: 1; m?: 'pen' | 'nopen' } // shell impact, crater size, armor result
    | { k: 'ric'; x: number; y: number; a: number } // ricochet
    | { k: 'boom'; x: number; y: number } // HE burst
    | { k: 'kill'; x: number; y: number; v: number } // tank destroyed; v = victim pilot
    | { k: 'txt'; x: number; y: number; s: string; c: string; sh?: number } // floating text, screen shake
    | { k: 'feed'; m: string; d: string; g: string } // kill feed line
    | { k: 'snd'; s: Sound }
    | { k: 'face'; f: Face } // which side of your tank was hit (armor diagram)
    | { k: 'banner'; t: string; s: string } // big centre-screen title
    | { k: 'shift'; map: number; seed: number } // Co-op: fade to the next battlefield
  );
