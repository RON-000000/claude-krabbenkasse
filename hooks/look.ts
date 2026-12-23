import type { Phase } from '../types'
import type { Outfit, Pose } from './figure'

/** Who stands at the till where nobody has a favorite. */
export const CASHIER: Outfit = { tone: 'honig', hat: 'zylinder', face: 'schnauz', sky: 'keiner' }
export const POSE_OF: Record<Phase, Pose> = { warm: 'kaffee', bald: 'schlafen', kalt: 'frieren' }
export const ASKING: Pose = 'kasse'
