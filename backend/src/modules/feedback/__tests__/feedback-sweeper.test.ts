const set = jest.fn();
const queryRaw = jest.fn();
const publishFeedbackAnalyze = jest.fn();
jest.mock('../../../config/redis', () => ({ ensureRedisConnected: async () => {}, redisClient: () => ({ set }) }));
jest.mock('../../../db', () => ({ prisma: { $queryRaw: queryRaw } }));
jest.mock('../../../rabbitmq/publisher', () => ({ publishFeedbackAnalyze }));

import { startFeedbackSweeperLoop } from '../feedback-sweeper.service';

describe('startFeedbackSweeperLoop', () => {
  let loop: { stop: () => void };
  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    publishFeedbackAnalyze.mockResolvedValue(undefined);
    loop = startFeedbackSweeperLoop({ intervalMs: 5_000 });
  });
  afterEach(() => {
    loop.stop();
    jest.useRealTimers();
  });

  it('requeues stuck reviews, even if one of them fails', async () => {
    set.mockResolvedValue('OK');
    queryRaw.mockResolvedValue([{ id: 1, comment: ' slow ' }, { id: 2, comment: 'good' }]);
    publishFeedbackAnalyze.mockRejectedValueOnce(new Error('queue down'));
    await jest.advanceTimersByTimeAsync(5_000);
    expect(publishFeedbackAnalyze.mock.calls).toEqual([
      [{ feedbackId: 1, comment: 'slow' }],
      [{ feedbackId: 2, comment: 'good' }],
    ]);
  });

  it('does nothing when another instance holds the lock', async () => {
    set.mockResolvedValue(null);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(set).toHaveBeenCalledTimes(1);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('stops sweeping after stop()', async () => {
    loop.stop();
    await jest.advanceTimersByTimeAsync(20_000);
    expect(set).not.toHaveBeenCalled();
  });
});
