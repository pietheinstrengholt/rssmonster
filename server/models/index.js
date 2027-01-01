'use strict';

import Sequelize from 'sequelize';
import pg from 'pg';

// ---- Load DB config (CommonJS via .cjs) ----
import dbConfig from '../config/config.cjs';

const env = process.env.NODE_ENV || 'development';
const config = dbConfig[env];

if (!config) {
  throw new Error(`No database configuration found for environment: ${env}`);
}

const sequelize = new Sequelize(config);

// Preserve numeric API values for counts, dimensions and IDs without rounding large receipts.
sequelize.afterConnect(connection => {
  connection.setTypeParser(pg.types.builtins.INT8, value => {
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : value;
  });
});

// ---- Import model factories ----
import UserModel from './user.js';
import OverviewRevisionModel from './overviewRevision.js';
import OidcIdentityModel from './oidcIdentity.js';
import OidcTransactionModel from './oidcTransaction.js';
import CategoryModel from './category.js';
import FeedModel from './feed.js';
import ArticleModel from './article.js';
import DeletedArticleModel from './deletedArticle.js';
import ArticleSyncActionModel from './articleSyncAction.js';
import TagModel from './tag.js';
import ActionModel from './action.js';
import SettingModel from './setting.js';
import SidebarSettingModel from './sidebarSetting.js';
import ArchivingSettingModel from './archivingSetting.js';
import ServerSettingModel from './serverSetting.js';
import InferenceSettingModel from './inferenceSetting.js';
import SmartFolderModel from './smartFolder.js';
import GeneratedFeedModel from './generatedFeed.js';
import EventModel from './event.js';
import IslandModel from './island.js';
import IslandTaxonomyModel from './islandTaxonomy.js';
import HotlinkModel from './hotlink.js';
import OfficialSourceModel from './officialSource.js';
import CrawlRunModel from './crawlRun.js';
import FeedCrawlResultModel from './feedCrawlResult.js';
import ProcessingFailureModel from './processingFailure.js';
import BriefingPreferenceModel from './briefingPreference.js';
import FeedUrlAliasModel from './feedUrlAlias.js';
import ReadingPositionModel from './readingPosition.js';
import ApplePushSubscriptionModel from './applePushSubscription.js';
import PushSubscriptionModel from './pushSubscription.js';
import ProcessingJobModel from './processingJob.js';
import WorkerLeaseModel from './workerLease.js';
import EmailVerificationTokenModel from './emailVerificationToken.js';
import PasswordResetTokenModel from './passwordResetToken.js';
import EmailDeliveryModel from './emailDelivery.js';
import WebhookModel from './webhook.js';
import WebhookConditionModel from './webhookCondition.js';
import WebhookDeliveryModel from './webhookDelivery.js';

// ---- Initialize models ----
const User = UserModel(sequelize);
const OverviewRevision = OverviewRevisionModel(sequelize);
const OidcIdentity = OidcIdentityModel(sequelize);
const OidcTransaction = OidcTransactionModel(sequelize);
const Category = CategoryModel(sequelize);
const Feed = FeedModel(sequelize);
const Article = ArticleModel(sequelize);
const DeletedArticle = DeletedArticleModel(sequelize);
const ArticleSyncAction = ArticleSyncActionModel(sequelize);
const Tag = TagModel(sequelize);
const Action = ActionModel(sequelize);
const Setting = SettingModel(sequelize);
const SidebarSetting = SidebarSettingModel(sequelize);
const ArchivingSetting = ArchivingSettingModel(sequelize);
const ServerSetting = ServerSettingModel(sequelize);
const InferenceSetting = InferenceSettingModel(sequelize);
const SmartFolder = SmartFolderModel(sequelize);
const GeneratedFeed = GeneratedFeedModel(sequelize);
const Event = EventModel(sequelize);
const Island = IslandModel(sequelize);
const IslandTaxonomy = IslandTaxonomyModel(sequelize);
const Hotlink = HotlinkModel(sequelize);
const OfficialSource = OfficialSourceModel(sequelize);
const CrawlRun = CrawlRunModel(sequelize);
const FeedCrawlResult = FeedCrawlResultModel(sequelize);
const ProcessingFailure = ProcessingFailureModel(sequelize);
const BriefingPreference = BriefingPreferenceModel(sequelize);
const FeedUrlAlias = FeedUrlAliasModel(sequelize);
const ReadingPosition = ReadingPositionModel(sequelize);
const ApplePushSubscription = ApplePushSubscriptionModel(sequelize);
const PushSubscription = PushSubscriptionModel(sequelize);
const ProcessingJob = ProcessingJobModel(sequelize);
const WorkerLease = WorkerLeaseModel(sequelize);
const EmailVerificationToken = EmailVerificationTokenModel(sequelize);
const PasswordResetToken = PasswordResetTokenModel(sequelize);
const EmailDelivery = EmailDeliveryModel(sequelize);
const Webhook = WebhookModel(sequelize);
const WebhookCondition = WebhookConditionModel(sequelize);
const WebhookDelivery = WebhookDeliveryModel(sequelize);

// ---- Associations ----
OidcIdentity.belongsTo(User, { foreignKey: 'userId', onDelete: 'CASCADE' });
User.hasMany(OidcIdentity, { foreignKey: 'userId', onDelete: 'CASCADE' });
OidcTransaction.belongsTo(User, { foreignKey: 'userId', onDelete: 'CASCADE' });
OidcTransaction.belongsTo(User, { foreignKey: 'linkUserId', as: 'linkUser', onDelete: 'CASCADE' });

// User ↔ Action
User.hasMany(ArticleSyncAction, { foreignKey: 'userId', onDelete: 'CASCADE' });
ArticleSyncAction.belongsTo(User, { foreignKey: 'userId', onDelete: 'CASCADE' });
User.hasMany(Action, { foreignKey: 'userId', onDelete: 'CASCADE' });
Action.belongsTo(User, { foreignKey: 'userId' });

// User ↔ Category
User.hasMany(Category, { foreignKey: 'userId', onDelete: 'CASCADE' });
Category.belongsTo(User, { foreignKey: 'userId' });

// User ↔ Feed
User.hasMany(Feed, { foreignKey: 'userId', onDelete: 'CASCADE' });
Feed.belongsTo(User, { foreignKey: 'userId' });

// User ↔ Feed URL Alias
User.hasMany(FeedUrlAlias, {
  foreignKey: 'userId',
  as: 'feedUrlAliases',
  onDelete: 'CASCADE'
});
FeedUrlAlias.belongsTo(User, { foreignKey: 'userId', as: 'user' });

ReadingPosition.belongsTo(User, { foreignKey: 'userId', onDelete: 'CASCADE' });
ReadingPosition.belongsTo(Article, { foreignKey: 'articleId', onDelete: 'CASCADE' });
User.hasMany(ApplePushSubscription, { foreignKey: 'userId', onDelete: 'CASCADE' });
ApplePushSubscription.belongsTo(User, { foreignKey: 'userId', as: 'user' });
User.hasMany(PushSubscription, {
  foreignKey: 'userId',
  as: 'pushSubscriptions',
  onDelete: 'CASCADE'
});
PushSubscription.belongsTo(User, { foreignKey: 'userId', as: 'user' });

DeletedArticle.belongsTo(User, { foreignKey: 'userId', onDelete: 'CASCADE' });
DeletedArticle.belongsTo(Feed, { foreignKey: 'feedId', onDelete: 'CASCADE' });

// User ↔ Article
User.hasMany(Article, { foreignKey: 'userId', onDelete: 'CASCADE' });
Article.belongsTo(User, { foreignKey: 'userId' });

// User ↔ OfficialSource
User.hasMany(OfficialSource, { foreignKey: 'userId', onDelete: 'CASCADE' });
OfficialSource.belongsTo(User, { foreignKey: 'userId' });

// User ↔ CrawlRun
User.hasMany(CrawlRun, { foreignKey: 'userId', onDelete: 'CASCADE' });
CrawlRun.belongsTo(User, { foreignKey: 'userId' });

// CrawlRun/Feed/User ↔ FeedCrawlResult
CrawlRun.hasMany(FeedCrawlResult, { foreignKey: 'crawlRunId', as: 'feedResults', onDelete: 'CASCADE' });
FeedCrawlResult.belongsTo(CrawlRun, { foreignKey: 'crawlRunId', as: 'crawlRun' });
User.hasMany(FeedCrawlResult, { foreignKey: 'userId', as: 'feedCrawlResults', onDelete: 'CASCADE' });
FeedCrawlResult.belongsTo(User, { foreignKey: 'userId', as: 'user' });
Feed.hasMany(FeedCrawlResult, { foreignKey: 'feedId', as: 'crawlResults', onDelete: 'CASCADE' });
FeedCrawlResult.belongsTo(Feed, { foreignKey: 'feedId', as: 'feed' });

// CrawlRun/User ↔ ProcessingFailure
CrawlRun.hasMany(ProcessingFailure, {
  foreignKey: 'crawlRunId',
  as: 'processingFailures',
  onDelete: 'CASCADE'
});
ProcessingFailure.belongsTo(CrawlRun, { foreignKey: 'crawlRunId', as: 'crawlRun' });
User.hasMany(ProcessingFailure, {
  foreignKey: 'userId',
  as: 'processingFailures',
  onDelete: 'CASCADE'
});
ProcessingFailure.belongsTo(User, { foreignKey: 'userId', as: 'user' });

// User/Article ↔ ProcessingJob
User.hasMany(ProcessingJob, {
  foreignKey: 'userId',
  as: 'processingJobs',
  onDelete: 'CASCADE'
});
ProcessingJob.belongsTo(User, { foreignKey: 'userId', as: 'user' });
Article.hasMany(ProcessingJob, {
  foreignKey: 'articleId',
  as: 'processingJobs',
  onDelete: 'SET NULL'
});
ProcessingJob.belongsTo(Article, {
  foreignKey: 'articleId',
  as: 'article',
  onDelete: 'SET NULL'
});

// User ↔ Email verification token
User.hasMany(EmailVerificationToken, {
  foreignKey: 'userId',
  as: 'emailVerificationTokens',
  onDelete: 'CASCADE'
});
EmailVerificationToken.belongsTo(User, { foreignKey: 'userId', as: 'user' });

// User ↔ Password reset token
User.hasMany(PasswordResetToken, {
  foreignKey: 'userId',
  as: 'passwordResetTokens',
  onDelete: 'CASCADE'
});
PasswordResetToken.belongsTo(User, { foreignKey: 'userId', as: 'user' });

// User ↔ Email delivery
User.hasMany(EmailDelivery, {
  foreignKey: 'userId',
  as: 'emailDeliveries',
  onDelete: 'CASCADE'
});
EmailDelivery.belongsTo(User, { foreignKey: 'userId', as: 'user' });

// User/Webhook/Article ↔ Webhook conditions and deliveries
User.hasMany(Webhook, { foreignKey: 'userId', as: 'webhooks', onDelete: 'CASCADE' });
Webhook.belongsTo(User, { foreignKey: 'userId', as: 'user' });
Webhook.hasMany(WebhookCondition, {
  foreignKey: 'webhookId',
  as: 'conditions',
  onDelete: 'CASCADE'
});
WebhookCondition.belongsTo(Webhook, { foreignKey: 'webhookId', as: 'webhook' });
Webhook.hasMany(WebhookDelivery, {
  foreignKey: 'webhookId',
  as: 'deliveries',
  onDelete: 'CASCADE'
});
WebhookDelivery.belongsTo(Webhook, { foreignKey: 'webhookId', as: 'webhook' });
Article.hasMany(WebhookDelivery, {
  foreignKey: 'articleId',
  as: 'webhookDeliveries',
  onDelete: 'CASCADE'
});
WebhookDelivery.belongsTo(Article, { foreignKey: 'articleId', as: 'article' });

// User ↔ BriefingPreference
User.hasOne(BriefingPreference, {
  foreignKey: 'userId',
  as: 'briefingPreference',
  onDelete: 'CASCADE'
});
BriefingPreference.belongsTo(User, { foreignKey: 'userId', as: 'user' });

User.hasOne(ArchivingSetting, {
  foreignKey: 'userId',
  as: 'archivingSetting',
  onDelete: 'CASCADE'
});
ArchivingSetting.belongsTo(User, { foreignKey: 'userId', as: 'user' });

User.hasOne(SidebarSetting, { foreignKey: 'userId', as: 'sidebarSetting', onDelete: 'CASCADE' });
SidebarSetting.belongsTo(User, { foreignKey: 'userId', as: 'user' });

// Category ↔ Feed
Category.hasMany(Feed, { foreignKey: 'categoryId', onDelete: 'CASCADE' });
Feed.belongsTo(Category, { foreignKey: 'categoryId' });

// Feed ↔ Feed URL Alias
Feed.hasMany(FeedUrlAlias, {
  foreignKey: 'feedId',
  as: 'urlAliases',
  onDelete: 'CASCADE'
});
FeedUrlAlias.belongsTo(Feed, { foreignKey: 'feedId', as: 'feed' });

// Feed ↔ Article
Feed.hasMany(Article, { foreignKey: 'feedId', onDelete: 'CASCADE' });
Article.belongsTo(Feed, { foreignKey: 'feedId' });

// Article ↔ Hotlink
Article.hasMany(Hotlink, {
  foreignKey: 'sourceArticleId',
  as: 'outboundHotlinks',
  onDelete: 'CASCADE'
});
Hotlink.belongsTo(Article, {
  foreignKey: 'sourceArticleId',
  as: 'sourceArticle'
});

// Article ↔ Tag
Article.hasMany(Tag, { foreignKey: 'articleId', onDelete: 'CASCADE' });
Tag.belongsTo(Article, { foreignKey: 'articleId' });

// User ↔ SmartFolder
User.hasMany(SmartFolder, { foreignKey: 'userId', onDelete: 'CASCADE' });
SmartFolder.belongsTo(User, { foreignKey: 'userId' });

// User ↔ GeneratedFeed
User.hasMany(GeneratedFeed, {
  foreignKey: 'userId',
  as: 'generatedFeeds',
  onDelete: 'CASCADE'
});
GeneratedFeed.belongsTo(User, { foreignKey: 'userId', as: 'user' });

// User ↔ Event
User.hasMany(Event, { foreignKey: 'userId', onDelete: 'CASCADE' });
Event.belongsTo(User, { foreignKey: 'userId' });

// User ↔ Island
User.hasMany(Island, { foreignKey: 'userId', onDelete: 'CASCADE' });
Island.belongsTo(User, { foreignKey: 'userId' });

// Event ↔ Article
Event.hasMany(Article, { foreignKey: 'eventId', onDelete: 'SET NULL', as: 'articles' });
Article.belongsTo(Event, { foreignKey: 'eventId', as: 'event' });
Event.belongsTo(Article, {
  as: 'representativeArticle',
  foreignKey: 'representativeArticleId',
  onUpdate: 'CASCADE',
  onDelete: 'CASCADE'
});
Event.belongsTo(Article, {
  as: 'developingArticle',
  foreignKey: 'developingArticleId',
  onUpdate: 'CASCADE',
  onDelete: 'SET NULL'
});

// Article duplicate traceability
Article.belongsTo(Article, { foreignKey: 'duplicateOfArticleId', as: 'canonicalArticle' });
Article.hasMany(Article, { foreignKey: 'duplicateOfArticleId', as: 'duplicateArticles' });

export default {
  sequelize,
  Sequelize,
  User,
  OverviewRevision,
  OidcIdentity,
  OidcTransaction,
  Category,
  Feed,
  Article,
  DeletedArticle,
  ArticleSyncAction,
  Tag,
  Action,
  Setting,
  ArchivingSetting,
  SidebarSetting,
  ServerSetting,
  InferenceSetting,
  SmartFolder,
  GeneratedFeed,
  Event,
  Island,
  IslandTaxonomy,
  Hotlink,
  OfficialSource,
  CrawlRun,
  FeedCrawlResult,
  ProcessingFailure,
  BriefingPreference,
  FeedUrlAlias,
  ReadingPosition,
  ApplePushSubscription,
  PushSubscription,
  ProcessingJob,
  WorkerLease,
  EmailVerificationToken,
  PasswordResetToken,
  EmailDelivery,
  Webhook,
  WebhookCondition,
  WebhookDelivery
};
