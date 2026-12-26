import { describe, expect, it } from 'vitest';
import { resolveEffectiveCrawlConfiguration } from '../../config/databaseRuntime.js';

describe('resolveEffectiveCrawlConfiguration', () => {
  it('uses the default batch size for invalid values', () => {
    expect(resolveEffectiveCrawlConfiguration({ environment: { CRAWL_USER_BATCH_SIZE: '-1' } }))
      .toEqual({ parallelProcessFlag: 0, userBatchSize: 5 });
  });

  it('preserves configured values', () => {
    const result = resolveEffectiveCrawlConfiguration({
      environment: {
        CRAWL_PARALLELPROCESSFLAG: '1',
        CRAWL_USER_BATCH_SIZE: '4'
      }
    });

    expect(result).toEqual({ parallelProcessFlag: 1, userBatchSize: 4 });
  });
});
