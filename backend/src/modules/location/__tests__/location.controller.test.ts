import type { Request, Response } from 'express';
import { getProvinces, getWardsByProvince } from '../location.controller';

function call(handler: typeof getProvinces, params: Record<string, string> = {}) {
  const json = jest.fn();
  handler({ params } as unknown as Request, { json } as unknown as Response);
  return json.mock.calls[0][0].data as { code: number; name: string }[];
}

describe('location controller', () => {
  it('lists the 34 provinces', () => {
    expect(call(getProvinces)).toHaveLength(34);
  });

  it('lists wards of a province, and none for an unknown code', () => {
    expect(call(getWardsByProvince, { provinceId: '1' })).toContainEqual({ code: 4, name: 'Phường Ba Đình' });
    expect(call(getWardsByProvince, { provinceId: 'nope' })).toEqual([]);
  });
});
