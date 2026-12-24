import { Router } from 'express';
import { dashboard, collectionSeries, scopes } from '../services/dashboardService';

const router = Router();
router.get('/', async (req, res) => {
  res.json(await dashboard(req));
});
router.get('/summary', async (req, res) => {
  res.json((await dashboard(req)).totals);
});
router.get('/collections', async (req, res) => {
  res.json(await collectionSeries(scopes(req).payment));
});
export default router;
