<template>
    <BaseDialog
        size="lg"
        icon="rss-fill"
        show-close
        close-label="Close feed dialog"
        :close-disabled="isBusy"
        @close="closeDialog"
    >
        <template #title>
            {{ isFirstFeed ? 'Add your first feed' : 'Add new feed' }}
        </template>

        <template #description>
            {{ isFirstFeed ? 'Add any RSS feed. No category required — you can organize it later.' : 'Enter the feed or website URL you want to follow.' }}
        </template>

            <!-- This piece of code is for adding new feeds -->
            <form id="new-feed-form" class="feed-form" @submit.prevent="feed.url ? newFeed() : checkWebsite()">
                <fieldset class="feed-form-fieldset" :disabled="isBusy">
                <!-- Instead of manipulating the store, we operate on a cloned object -->
                <div>
                    <section class="feed-form-section">
                        <span class="feed-form-icon" aria-hidden="true">
                            <BootstrapIcon icon="link-45deg" />
                        </span>

                        <div class="feed-form-content">
                            <label class="app-form-label" for="feed-url">Feed or website URL</label>
                            <input
                                id="feed-url"
                                v-model="url"
                                type="text"
                                inputmode="url"
                                placeholder="Enter feed or website URL..."
                                autocomplete="url"
                                class="app-form-control"
                                @input="resetValidatedFeed"
                            >
                            <p class="feed-form-help">Examples: https://example.com/feed, https://example.com</p>
                        </div>
                    </section>

                    <section class="feed-form-section">
                        <span class="feed-form-icon" aria-hidden="true">
                            <BootstrapIcon icon="folder-fill" />
                        </span>

                        <div class="feed-form-content">
                            <div class="feed-form-label-row">
                                <label class="app-form-label" for="feed-category">Category</label>
                                <button type="button" class="app-button app-button--compact" :aria-expanded="showCreateCategory" @click="showCreateCategory = !showCreateCategory">+ Create category</button>
                            </div>
                            <div v-if="showCreateCategory">
                                <label class="app-form-label" for="inline-category-name">Category name</label>
                                <input id="inline-category-name" v-model="categoryName" class="app-form-control" />
                                <button type="button" class="app-button app-button--secondary app-button--compact" :disabled="!categoryName.trim() || submitDisabled" @click="addCategory">Add category</button>
                                <p v-if="categoryError" role="alert">{{ categoryError }}</p>
                            </div>
                            <select id="feed-category" v-model="selectedCategory" class="app-form-select" aria-label="Select Category">
                                <option v-if="!overviewStore.categories.length" :value="null">Uncategorized</option>
                                <option v-for="category in overviewStore.categories" :value="category.id" :key="category.id" v-bind:id="category.id">{{ category.name }}</option>
                            </select>
                            <p v-if="isFirstFeed" class="feed-form-help">Feeds can be added immediately and organized later. You don’t need to create a category first.</p>
                        </div>
                    </section>

                    <!--Dropdown for selecting the date -->
                    <section class="feed-form-section">
                        <span class="feed-form-icon" aria-hidden="true">
                            <BootstrapIcon icon="clock-fill" />
                        </span>

                        <div class="feed-form-content">
                            <label class="app-form-label" for="feed-crawl-since">Crawl since</label>
                            <p class="feed-form-description">Only fetch articles published within this period.</p>
                            <select id="feed-crawl-since" v-model="crawlSince" class="app-form-select" aria-label="Select how far back to crawl">
                                <option value="7d">Last 7 days (default)</option>
                                <option value="1m">Last 1 month</option>
                                <option value="3m">Last 3 months</option>
                                <option value="1y">Last 1 year</option>
                                <option value="all">Everything</option>
                            </select>
                        </div>
                    </section>

                    <FeedAuthentication ref="authentication" id="new-feed-authentication" v-model="authentication" @change="resetValidatedFeed" />

                    <aside class="feed-modal-tip">
                        <span class="feed-modal-tip-icon" aria-hidden="true">
                            <BootstrapIcon icon="info-lg" />
                        </span>
                        <div>
                            <strong>Tip</strong>
                            <p>You can change these settings later in feed settings.</p>
                        </div>
                    </aside>
                </div>

                <div class="feed-modal-status" aria-live="polite">
                    <span v-if="limitMessage" class="feed-modal-error">{{ limitMessage }}</span>
                    <span v-else-if="ajaxRequest">Please wait…</span>
                    <span class="feed-modal-error" v-else-if="error_msg">{{ error_msg }}</span>
                </div>

                <div v-if="manualSubscriptionToken" class="feed-manual-warning">
                    <p>If this is the direct feed URL, you can add it now. RSSMonster will try again during scheduled crawls. Articles will appear once the publisher allows access.</p>
                    <button type="button" class="app-button app-button--warning app-button--compact" :disabled="submitDisabled" :aria-busy="forceAdding ? 'true' : 'false'" @click="forceAdd">
                        <BootstrapIcon icon="shield-exclamation" aria-hidden="true" />
                        {{ forceAdding ? 'Adding…' : 'Add feed anyway' }}
                    </button>
                </div>

                <div v-if="showHtmlXpathFallback" class="feed-html-xpath-fallback">
                    <p>This website does not expose a supported feed. You can try following it by extracting articles from its HTML.</p>
                    <button type="button" class="app-button app-button--outline-secondary app-button--compact" :disabled="isBusy" @click="openHtmlXpathFallback">
                        <BootstrapIcon icon="code-slash" aria-hidden="true" />
                        Use HTML + XPath (Web scraping)
                    </button>
                </div>

                <div v-if="feed.url" class="feed-preview-fields">
                    <section class="feed-form-section">
                        <span class="feed-form-icon" aria-hidden="true">
                            <BootstrapIcon icon="rss-fill" />
                        </span>

                        <div class="feed-form-content">
                            <label class="app-form-label" for="inputFeedName">Feed name</label>
                            <input id="inputFeedName" type="text" v-model="feed.feedName" class="app-form-control" placeholder="Feed name">
                        </div>
                    </section>

                    <section class="feed-form-section">
                        <span class="feed-form-icon" aria-hidden="true">
                            <BootstrapIcon icon="card-text" />
                        </span>

                        <div class="feed-form-content">
                            <label class="app-form-label" for="inputFeedDescription">Feed description</label>
                            <input id="inputFeedDescription" type="text" v-model="feed.feedDesc" class="app-form-control" placeholder="Feed description">
                        </div>
                    </section>
                </div>

                </fieldset>
            </form>
        <template #footer>
            <InlineActionError v-if="saveError" :message="saveError" :busy="isBusy" @retry="newFeed" />
            <button type="button" class="app-button app-button--secondary base-dialog__button base-dialog__button--secondary feed-modal-action" :disabled="isBusy" @click="closeDialog">
                Cancel
            </button>

            <button v-if="feed.url" type="button" class="app-button app-button--primary base-dialog__button base-dialog__button--primary feed-modal-action" :disabled="submitDisabled || !feed.feedName?.trim()" :aria-busy="saving ? 'true' : 'false'" @click="newFeed">
                <BootstrapIcon icon="check2" aria-hidden="true" />
                {{ saving ? 'Saving…' : saveRateLimited ? 'Retry save' : isFirstFeed ? 'Add feed' : 'Save changes' }}
            </button>

            <button
                v-else
                type="submit"
                form="new-feed-form"
                class="app-button app-button--primary base-dialog__button base-dialog__button--primary feed-modal-action"
                :disabled="submitDisabled || !hasValidUrl"
                :aria-busy="ajaxRequest ? 'true' : 'false'"
            >
                {{ ajaxRequest ? 'Validating…' : manualSubscriptionToken ? 'Retry validation' : 'Validate feed' }}
            </button>
        </template>
    </BaseDialog>
</template>

<style scoped>
.feed-form-label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
}

.feed-form-icon,
.feed-modal-tip-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
}

.feed-form,
.feed-form-fieldset {
    min-width: 0;
}

.feed-form-fieldset {
    margin: 0;
    padding: 0;
    border: 0;
}

.feed-form-section {
    display: grid;
    grid-template-columns: 2rem 1fr;
    gap: 0.75rem;
    padding: 0.625rem 0;
    border-bottom: 1px solid var(--border-subtle);
}

.feed-form-section:first-child {
    padding-top: 0;
}

.feed-form-icon {
    width: 2rem;
    height: 2rem;
    border-radius: 0.375rem;
    background: var(--color-primary-soft);
    color: var(--color-primary);
    font-size: 0.9rem;
}

.feed-form-content label {
    display: block;
    margin-bottom: 0.375rem;
    color: var(--text-primary);
    font-size: 0.875rem;
    font-weight: 600;
}

.feed-form-description,
.feed-form-help {
    margin: 0 0 0.5rem;
    color: var(--text-secondary);
    font-size: 0.75rem;
    line-height: 1.4;
}

.feed-form-help {
    margin: 0.375rem 0 0;
}

.feed-form-content .app-form-control,
.feed-form-content .app-form-select {
    height: 2.5rem;
    border-radius: 0.375rem;
    font-size: 0.8125rem;
}

.feed-modal-tip {
    display: flex;
    gap: 0.75rem;
    align-items: flex-start;
    margin: 0.75rem 0 1rem;
    padding: 0.625rem 0.75rem;
    border: 1px solid var(--settings-info-border);
    border-radius: 0.375rem;
    background: var(--settings-info-bg);
    color: var(--settings-info-text);
}

.feed-modal-tip-icon {
    width: 2rem;
    height: 2rem;
    flex: 0 0 2rem;
    border-radius: 999px;
    background: var(--color-primary);
    color: var(--text-inverted);
}

.feed-modal-tip strong {
    display: block;
    margin-bottom: 0.125rem;
    color: var(--text-primary);
    font-size: 0.8125rem;
}

.feed-modal-tip p {
    margin: 0;
    color: var(--text-secondary);
    font-size: 0.75rem;
}

.feed-modal-empty {
    padding: 0.75rem 0 1rem;
    color: var(--text-secondary);
}

.feed-modal-empty p {
    margin: 0 0 0.375rem;
}

.feed-modal-status {
    display: grid;
    gap: 0.375rem;
    min-height: 1.5rem;
    margin-bottom: 0.75rem;
    color: var(--text-secondary);
    font-size: 14px;
}

.feed-modal-error {
    color: var(--text-error);
}

.feed-manual-warning {
    display: grid;
    gap: 0.5rem;
    margin: 0 0 1rem;
    padding: 0.75rem;
    border: 1px solid var(--border-warning);
    border-radius: 0.375rem;
    background: var(--surface-warning);
    color: var(--color-warning);
}

.feed-html-xpath-fallback {
    display: grid;
    gap: 0.5rem;
    margin: 0 0 1rem;
    padding: 0.75rem;
    border: 1px solid var(--settings-info-border);
    border-radius: 0.375rem;
    background: var(--settings-info-bg);
    color: var(--settings-info-text);
}

.feed-manual-warning p,
.feed-html-xpath-fallback p {
    margin: 0;
    font-size: 14px;
    line-height: 1.45;
}

.feed-preview-fields {
    margin-top: 0.375rem;
}

.feed-modal-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
}

.feed-form-icon :deep(svg),
.feed-modal-tip-icon :deep(svg) {
    width: 1em;
    height: 1em;
}

:global(:root[data-theme='dark']) .feed-form-section {
    border-color: var(--border-subtle);
}

:global(:root[data-theme='dark'] .feed-form-icon) {
    background: var(--color-primary-surface-dark);
}

:global(:root[data-theme='dark']) .feed-modal-tip {
    background: var(--settings-info-bg);
    border-color: var(--settings-info-border);
    color: var(--settings-info-text);
}

:global(:root[data-theme='dark']) .feed-manual-warning {
    background: var(--surface-warning);
    border-color: var(--border-warning);
    color: var(--color-warning);
}

:global(:root[data-theme='dark']) .feed-html-xpath-fallback {
    background: var(--settings-info-bg);
    border-color: var(--settings-info-border);
    color: var(--settings-info-text);
}

@media (max-width: 879px) {
    .feed-form-section {
        gap: 0.625rem;
    }

    .feed-modal-action {
        width: 100%;
    }
}
</style>

<script>
import { requestLimitNotice } from '../../../services/retryAfter.js';
import InlineActionError from '../../shared/InlineActionError.vue';
import { mapStores } from 'pinia';
import { useOverviewStore } from '../../../store/overview.js';
import { useUiStore } from '../../../store/ui.js';
import { createCategory } from '../../../api/categories';
import { validateFeed, createFeed } from '../../../api/feeds';
import BaseDialog from '../BaseDialog.vue';
import FeedAuthentication from './FeedAuthentication.vue';

// Keeps request-specific validation errors out of the scraper fallback path.
const isActionableValidationError = error => {
    const data = error?.response?.data;
    return error?.response?.status === 409
        || ['FEED_DISCOVERY_TIMEOUT', 'FEED_BOT_PROTECTION', 'FEED_TEMPORARILY_UNAVAILABLE', 'FEED_HTTP_ERROR',
            'FEED_VALIDATION_FAILED', 'INVALID_MANUAL_SUBSCRIPTION', 'FEED_AUTHENTICATION_FAILED', 'FEED_ACCESS_DENIED', 'FEED_AUTHENTICATION_ORIGIN_CHANGED'].includes(data?.code)
        || data?.error_msg === 'Feed already exists.'
        || data?.error_msg === 'Category is invalid.';
};

export default {
    name: 'NewFeed',
    emits: ['saved'],
    components: {
        InlineActionError,
        BaseDialog,
        FeedAuthentication
    },
    // Initializes the feed discovery workflow state.
    data() {
        return {
          limitMessage: '',
          limitTimer: null,
          saveError: '',
          saveRateLimited: false,
          showCreateCategory: false,
          categoryName: '',
          categoryError: '',
          creatingCategory: false,
          ajaxRequest: false,
          forceAdding: false,
          saving: false,
          error_msg: "",
          manualSubscriptionToken: null,
          showHtmlXpathFallback: false,
          url: null,
          feed: {},
          authentication: { authenticationType: null, authenticationUsername: '', authenticationPassword: '' },
          selectedCategory: null,
          crawlSince: '7d'
        };
    },
    computed: {
      ...mapStores(useOverviewStore, useUiStore),
        isFirstFeed() {
            return this.overviewStore.categories.length === 0;
        },
        authenticationData() {
            return this.authentication.authenticationType === 'basic' ? this.authentication : {};
        },
        // Locks incompatible actions while any feed request is pending.
        isBusy() {
            return this.ajaxRequest || this.forceAdding || this.saving || this.creatingCategory;
        },
        submitDisabled() {
            return this.isBusy || this.limitTimer !== null;
        },
        // Produces an absolute HTTP(S) URL for a qualified domain, including inputs without a protocol.
        normalizedUrl() {
            const value = String(this.url || '').trim();
            if (!value) {
                return null;
            }

            try {
                const hasProtocol = /^[a-z][a-z\d+.-]*:\/\//i.test(value);
                const absoluteUrl = hasProtocol ? value : `https://${value}`;
                const parsedUrl = new URL(absoluteUrl);
                const labels = parsedUrl.hostname.split('.');
                const hasValidLabels = labels.every(label =>
                    /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label)
                );
                const isValid = ['http:', 'https:'].includes(parsedUrl.protocol)
                    && !parsedUrl.username && !parsedUrl.password
                    && labels.length >= 2
                    && labels.at(-1).length >= 2
                    && hasValidLabels;

                return isValid ? absoluteUrl : null;
            } catch {
                return null;
            }
        },
        // Reports whether the entered value can be submitted as a supported feed URL.
        hasValidUrl() {
            return Boolean(this.normalizedUrl);
        }
    },
    watch: {
        // Keeps the model aligned with the first category that the native select displays.
        'overviewStore.categories': {
            immediate: true,
            handler(categories) {
                if (!categories.length) {
                    this.selectedCategory = null;
                    return;
                }
                if (!categories.some(category => category.id === this.selectedCategory)) {
                    this.selectedCategory = categories[0].id;
                }
            }
        }
    },
    created() {
        this.restoreRequestLimit();
        const draft = this.uiStore.htmlXpathDraft;
        if (!draft) return;

        this.url = draft.url || null;
        if (this.overviewStore.categories.some(category => category.id === draft.categoryId)) {
            this.selectedCategory = draft.categoryId;
        }
        this.crawlSince = draft.crawlSince || '7d';
        if (draft.accepted && draft.preview) {
            const effectiveUrl = draft.preview.feed?.effectiveUrl || draft.url;
            let fallbackDescription = 'Articles extracted from this webpage.';
            try {
                fallbackDescription = `Articles extracted from ${new URL(effectiveUrl).hostname}.`;
            } catch {
                // The URL was already validated by the server; retain the neutral fallback.
            }
            this.feed = {
                feedName: draft.preview.feed?.title || 'Webpage feed',
                feedDesc: draft.preview.feed?.description || fallbackDescription,
                feedType: 'html_xpath',
                url: effectiveUrl,
                sourceConfig: draft.sourceConfig
            };
        }
        this.uiStore.setHtmlXpathDraft(null);
    },
    beforeUnmount() {
        clearTimeout(this.limitTimer);
    },
    methods: {
        showRequestLimit(error) {
            const notice = requestLimitNotice(error);
            if (!notice) return false;
            if (notice.delay) {
                this.uiStore.setFeedRequestLimit(notice);
                this.restoreRequestLimit();
            } else {
                this.limitMessage = notice.message;
            }
            return true;
        },
        restoreRequestLimit() {
            const limit = this.uiStore.feedRequestLimit;
            if (!limit) return;
            const remaining = limit.retryAt - Date.now();
            if (remaining <= 0) {
                this.uiStore.setFeedRequestLimit(null);
                return;
            }
            this.limitMessage = limit.message;
            this.limitTimer = setTimeout(() => {
                this.uiStore.setFeedRequestLimit(null);
                this.limitTimer = null;
                this.limitMessage = '';
            }, remaining);
        },
        async addCategory() {
            if (this.submitDisabled || !this.categoryName.trim()) return;
            this.limitMessage = '';
            this.creatingCategory = true;
            this.categoryError = '';
            try {
                const { data } = await createCategory(this.categoryName.trim());
                this.overviewStore.addCategory(data);
                this.selectedCategory = data.id;
                this.showCreateCategory = false;
                this.categoryName = '';
            } catch (error) {
                if (this.showRequestLimit(error)) return;
                this.categoryError = 'Category wasn’t added. Please try again.';
            } finally {
                this.creatingCategory = false;
            }
        },
        reconcileFeed(result) {
            this.feed = result.data.feed;
            if (result.data.category && !this.overviewStore.categories.some(category => category.id === result.data.category.id)) {
                this.overviewStore.addCategory(result.data.category);
            }
            this.overviewStore.addFeed(this.feed.categoryId ?? this.selectedCategory, this.feed);
            this.$emit('saved');
        },
        // Invalidates metadata from an earlier URL as soon as the user edits the input.
        resetValidatedFeed() {
            this.saveRateLimited = false;
            this.saveError = '';
            this.feed = {};
            this.error_msg = '';
            this.manualSubscriptionToken = null;
            this.showHtmlXpathFallback = false;
        },
        // Closes the dialog only when no feed request is pending.
        closeDialog() {
            if (this.isBusy) {
                return;
            }

            this.uiStore.setShowModal('');
        },
        // Opens the initial HTML/XPath configuration surface after feed discovery fails.
        openHtmlXpathFallback() {
            if (this.isBusy || !this.showHtmlXpathFallback) {
                return;
            }

            this.startHtmlXpathAnalysis();
        },
        // Starts a one-time analysis whose successful result is shown in the preview dialog.
        startHtmlXpathAnalysis(pageUrl = this.normalizedUrl) {
            this.uiStore.setHtmlXpathDraft({
                url: pageUrl,
                categoryId: this.selectedCategory,
                crawlSince: this.crawlSince,
                autoAnalyze: true
            });
            this.uiStore.setShowModal('HtmlXpathFeed');
        },
        // Discovers feed metadata for the submitted URL.
        async checkWebsite() {
            if (this.submitDisabled || !this.hasValidUrl) {
                return;
            }
            if (!this.$refs.authentication.validate()) return;

            //set ajaxRequest to true so the please wait shows up the screen
            this.resetValidatedFeed();
            this.limitMessage = '';
            this.ajaxRequest = true;

            try {
                const result = await validateFeed(this.normalizedUrl, this.selectedCategory,
                    ...(this.authentication.authenticationType === 'basic' ? [this.authenticationData] : []));
                this.feed = {
                    ...result.data,
                    feedName: result.data.feedName || new URL(result.data.url || this.normalizedUrl).hostname
                };
            } catch (error) {
                if (this.showRequestLimit(error)) return;
                const data = error.response?.data;
                if (['ECONNABORTED', 'ETIMEDOUT'].includes(error.code)) {
                    this.error_msg = 'Feed validation timed out. Please try again.';
                } else if (data?.code === 'NON_FEED_CONTENT') {
                    this.showHtmlXpathFallback = true;
                    this.startHtmlXpathAnalysis(data.pageUrl || this.normalizedUrl);
                } else {
                    this.manualSubscriptionToken = data?.manualSubscriptionToken || null;
                    this.error_msg = isActionableValidationError(error)
                        ? data.error_msg
                        : 'Could not validate this feed. The URL may be invalid or the host may be unavailable.';
                }
                console.error('Error validating feed');
            } finally {
                this.ajaxRequest = false;
            }
        },
        // Creates a feed directly when automated discovery is blocked.
        async forceAdd() {
            if (this.submitDisabled || !this.manualSubscriptionToken || !this.hasValidUrl) return;
            if (!this.$refs.authentication.validate()) return;

            this.limitMessage = '';
            this.forceAdding = true;
            try {
                const feedUrl = this.normalizedUrl;
                const result = await createFeed({
                    ...this.authenticationData,
                    categoryId: this.selectedCategory,
                    manualSubscriptionToken: this.manualSubscriptionToken,
                    feedName: new URL(feedUrl).hostname,
                    feedDesc: null,
                    feedType: 'rss',
                    url: feedUrl,
                    status: 'active',
                    crawlSince: this.crawlSince
                });

                this.reconcileFeed(result);
                this.uiStore.setShowModal('');
            } catch (error) {
                if (this.showRequestLimit(error)) return;
                if (isActionableValidationError(error)) {
                    this.manualSubscriptionToken = null;
                    this.error_msg = error.response.data.error_msg;
                } else {
                    this.error_msg = 'Could not add this feed. Please try again.';
                }
                console.error('Error force-adding feed');
            } finally {
                this.forceAdding = false;
            }
        },
        // Persists a validated feed and reconciles it through the store.
        async newFeed() {
            if (this.submitDisabled || !this.feed.feedName?.trim()) {
                return;
            }
            if (!this.$refs.authentication.validate()) return;

            this.limitMessage = '';
            this.saveError = '';
            this.saveRateLimited = false;
            this.saving = true;
            try {
                const result = await createFeed({
                    ...this.authenticationData,
                    categoryId: this.selectedCategory,
                    feedName: this.feed.feedName,
                    feedDesc: this.feed.feedDesc,
                    feedType: this.feed.feedType,
                    url: this.feed.url,
                    status: 'active',
                    crawlSince: this.crawlSince,
                    ...(this.feed.feedType === 'html_xpath'
                        ? { sourceConfig: this.feed.sourceConfig }
                        : {})
                });

                //overwrite results with results from the database
                this.feed = result.data.feed;

                // Reconcile the API response through the store's normalization contract.
                this.reconcileFeed(result);

                //close modal
                this.uiStore.setShowModal('');
            } catch (error) {
                if (this.showRequestLimit(error)) {
                    this.saveRateLimited = true;
                    this.limitMessage = `Feed wasn’t added. ${this.limitMessage} Your details are still here.`;
                    return;
                }
                console.error('Error adding feed');
                this.saveError = 'Feed wasn’t added. Your details are still here. Try again.';
            } finally {
                this.saving = false;
            }
        }
    }
}
</script>
