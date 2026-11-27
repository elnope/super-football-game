import { FormationId, FormationSlot } from '../types/game';

/**
 * Normalized formation coordinates for a team attacking toward +X.
 * x in [-0.94, +0.45] at kickoff/balanced shape (mapped onto 105m x 68m pitch).
 * z in [-0.82, +0.82].
 */
export const FORMATIONS: Record<FormationId, FormationSlot[]> = {
  '4-3-3': [
    { role: 'GK',  x: -0.92, z:  0.00 },
    { role: 'LB',  x: -0.58, z: -0.72 },
    { role: 'LCB', x: -0.64, z: -0.24 },
    { role: 'RCB', x: -0.64, z:  0.24 },
    { role: 'RB',  x: -0.58, z:  0.72 },
    { role: 'CDM', x: -0.32, z:  0.00 },
    { role: 'LCM', x: -0.10, z: -0.34 },
    { role: 'RCM', x: -0.10, z:  0.34 },
    { role: 'LW',  x:  0.28, z: -0.66 },
    { role: 'ST',  x:  0.36, z:  0.00 },
    { role: 'RW',  x:  0.28, z:  0.66 },
  ],
  '4-2-3-1': [
    { role: 'GK',  x: -0.92, z:  0.00 },
    { role: 'LB',  x: -0.58, z: -0.72 },
    { role: 'LCB', x: -0.64, z: -0.24 },
    { role: 'RCB', x: -0.64, z:  0.24 },
    { role: 'RB',  x: -0.58, z:  0.72 },
    { role: 'CDM', x: -0.32, z: -0.22 },
    { role: 'CDM', x: -0.32, z:  0.22 },
    { role: 'LW',  x:  0.14, z: -0.66 },
    { role: 'CAM', x:  0.12, z:  0.00 },
    { role: 'RW',  x:  0.14, z:  0.66 },
    { role: 'ST',  x:  0.38, z:  0.00 },
  ],
  '4-4-2': [
    { role: 'GK',  x: -0.92, z:  0.00 },
    { role: 'LB',  x: -0.58, z: -0.72 },
    { role: 'LCB', x: -0.64, z: -0.24 },
    { role: 'RCB', x: -0.64, z:  0.24 },
    { role: 'RB',  x: -0.58, z:  0.72 },
    { role: 'LM',  x: -0.08, z: -0.72 },
    { role: 'LCM', x: -0.18, z: -0.24 },
    { role: 'RCM', x: -0.18, z:  0.24 },
    { role: 'RM',  x: -0.08, z:  0.72 },
    { role: 'LST', x:  0.34, z: -0.22 },
    { role: 'RST', x:  0.34, z:  0.22 },
  ],
  '3-5-2': [
    { role: 'GK',  x: -0.92, z:  0.00 },
    { role: 'LCB', x: -0.64, z: -0.44 },
    { role: 'CB',  x: -0.68, z:  0.00 },
    { role: 'RCB', x: -0.64, z:  0.44 },
    { role: 'LWB', x: -0.16, z: -0.76 },
    { role: 'CDM', x: -0.34, z:  0.00 },
    { role: 'LCM', x: -0.06, z: -0.30 },
    { role: 'RCM', x: -0.06, z:  0.30 },
    { role: 'RWB', x: -0.16, z:  0.76 },
    { role: 'LST', x:  0.35, z: -0.22 },
    { role: 'RST', x:  0.35, z:  0.22 },
  ],
};
