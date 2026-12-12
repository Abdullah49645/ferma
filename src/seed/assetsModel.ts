/**
 * The Assets schema Ferma creates: object types and their attributes.
 * Attribute codes come from the Assets REST API: type 0 = default type (defaultTypeId: 0 Text, 1 Integer, 6 DateTime),
 * type 1 = reference to another object type.
 * Every object also gets "Ferma ID" so re-running the seeder finds existing objects instead of duplicating them.
 */

export const SCHEMA = { name: 'Ferma', key: 'FERMA', description: 'Race cars, chassis, parts and spares used by Ferma repair planning.' };

export type AttrDef =
  | { name: string; kind: 'text' }
  | { name: string; kind: 'integer' }
  | { name: string; kind: 'datetime' }
  | { name: string; kind: 'ref'; to: ObjectTypeName };

export type ObjectTypeName = 'Chassis' | 'Car' | 'Part Type' | 'Part';

export const FERMA_ID = 'Ferma ID';

/** Ordered so that referenced types exist before the types that point to them. */
export const OBJECT_TYPES: { name: ObjectTypeName; description: string; iconHint: string[]; attributes: AttrDef[] }[] = [
  {
    name: 'Chassis',
    description: 'A survival cell (race or spare).',
    iconHint: ['Car', 'Vehicle', 'Hardware', 'Server'],
    attributes: [
      { name: FERMA_ID, kind: 'text' },
      { name: 'Serial', kind: 'text' },
      { name: 'Role', kind: 'text' },
    ],
  },
  {
    name: 'Car',
    description: 'A race car entry, by car number.',
    iconHint: ['Car', 'Vehicle', 'Truck'],
    attributes: [
      { name: FERMA_ID, kind: 'text' },
      { name: 'Car number', kind: 'integer' },
      { name: 'Chassis', kind: 'ref', to: 'Chassis' },
    ],
  },
  {
    name: 'Part Type',
    description: 'A part design, by part number.',
    iconHint: ['Component', 'Hardware', 'Box', 'Package'],
    attributes: [
      { name: FERMA_ID, kind: 'text' },
      { name: 'Part number', kind: 'text' },
      { name: 'Area', kind: 'text' },
    ],
  },
  {
    name: 'Part',
    description: 'A physical part: installed on a car, or a spare with location and ETA.',
    iconHint: ['Component', 'Hardware', 'Box'],
    attributes: [
      { name: FERMA_ID, kind: 'text' },
      { name: 'Serial', kind: 'text' },
      { name: 'Part type', kind: 'ref', to: 'Part Type' },
      { name: 'Installed on', kind: 'ref', to: 'Car' },
      { name: 'Location', kind: 'text' },
      { name: 'Available at', kind: 'datetime' },
      { name: 'Cover for', kind: 'ref', to: 'Car' },
    ],
  },
];
