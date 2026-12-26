export const resolveEffectiveCrawlConfiguration = ({ environment = process.env } = {}) => {
  const configuredParallelFlag = Number(environment.CRAWL_PARALLELPROCESSFLAG || 0);
  const parsedUserBatchSize = Number.parseInt(environment.CRAWL_USER_BATCH_SIZE, 10);
  const configuredUserBatchSize = Number.isInteger(parsedUserBatchSize) &&
    parsedUserBatchSize > 0
    ? parsedUserBatchSize
    : 5;

  return {
    parallelProcessFlag: configuredParallelFlag,
    userBatchSize: configuredUserBatchSize
  };
};
