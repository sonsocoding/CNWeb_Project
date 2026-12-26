import type { Request, Response } from 'express';
import { success } from '../../utils/response';
// Snapshot of https://provinces.open-api.vn/api/v2/?depth=2 (2025 units: Province -> Ward, no District),
// trimmed to { code, name } and sorted by name. Codes are what User.provinceId / wardId store.
import locations from '../../data/vn-locations.json';

const provinces = locations.map(({ code, name }) => ({ code, name }));
const wardsByProvince = new Map(locations.map((p) => [String(p.code), p.wards]));

export function getProvinces(_req: Request, res: Response): void {
  res.json(success(provinces));
}

export function getWardsByProvince(req: Request, res: Response): void {
  const { provinceId } = req.params as { provinceId: string };
  res.json(success(wardsByProvince.get(provinceId) ?? []));
}
