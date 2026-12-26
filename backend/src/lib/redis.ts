import { Redis } from '@upstash/redis';

// REST client for UPSTASH_REDIS_REST_URL / _TOKEN. The app's own features use the TCP client in
// config/redis.ts (REDIS_URL), which works with both local Redis and Upstash.
export function upstashRedis(): Redis {
  return Redis.fromEnv();
}
