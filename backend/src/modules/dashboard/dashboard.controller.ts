import type { NextFunction, Request, Response } from 'express';
import { success } from '../../utils/response';
import * as dashboardService from './dashboard.service';

export async function getSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await dashboardService.getDashboardSummary(req.query);
    res.json(success(data, 'Summary fetched successfully'));
  } catch (err) {
    next(err);
  }
}

export async function getRevenueComparison(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await dashboardService.getRevenueComparison(req.query);
    res.json(success(data, 'Revenue comparison fetched'));
  } catch (err) {
    next(err);
  }
}
