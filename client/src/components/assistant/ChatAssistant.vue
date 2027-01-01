<template>
  <section v-if="selectionStore.currentSelection.AssistantEnabled" id="inputArea" aria-label="Chat assistant">
    <div ref="thread" class="thread" @scroll="trackScroll">
      <div v-if="!messages.length" class="welcome">
        <img src="../../assets/images/monster-ui-128.webp" width="60" height="60" alt="" />
        <h1>What would you like to know?</h1>
        <p>Search your feeds, catch up on stories or explore a topic.</p>
        <button v-for="suggestion in suggestions" :key="suggestion.prompt" class="suggestion"
          type="button" @click="askSuggestion(suggestion.prompt)">
          <BootstrapIcon :icon="suggestion.icon" />
          <span>{{ suggestion.prompt }}</span>
          <BootstrapIcon icon="arrow-right" />
        </button>
      </div>
      <div v-else class="agent-chat-conversation" aria-live="polite">
        <div v-for="(message, index) in messages" :key="index" class="turn">
          <div v-if="message.role === 'user'" class="user-message">
            <span class="agent-chat-message-author app-visually-hidden">You</span>
            <div class="user-message-content">{{ message.content }}</div>
          </div>
          <div v-else class="assistant-message">
            <div class="agent-chat-message-author">
              <img src="../../assets/images/monster-ui-64.webp" alt="" width="24" height="24" />
              Assistant
            </div>
            <div class="assistant-message-content" v-html="message.content" @click="openLink"></div>
            <template v-if="index === messages.length - 1">
              <div v-if="isLoading" class="loading-spinner" role="status">
                <span class="app-loading-indicator app-loading-indicator--accent" aria-hidden="true"></span>
                {{ streamingStatus }}
              </div>
              <button v-else-if="message.confirmRefresh" class="agent-chat-button agent-chat-button--primary"
                type="button" @click="refreshAll(message)">Refresh all active feeds</button>
              <button v-else-if="message.failed" class="agent-chat-button agent-chat-button--secondary"
                type="button" @click="retry">Try again</button>
            </template>
          </div>
        </div>
      </div>
    </div>
    <div class="composer">
      <label for="chatTextarea" class="app-visually-hidden">What would you like to know?</label>
      <textarea id="chatTextarea" ref="question" v-model="chatInput" rows="2" placeholder="Ask about your feeds…"
        autocomplete="off" autocapitalize="sentences" data-lpignore="true" data-1p-ignore="true"
        data-form-type="other" @keydown.enter="handleChatEnter"></textarea>
      <div class="agent-chat-actions">
        <button type="button" class="agent-chat-button agent-chat-button--secondary"
          :disabled="!messages.length" @click="clearConversation">Clear</button>
        <button type="button" class="agent-chat-button agent-chat-button--primary" :disabled="!chatInput.trim() || isLoading"
          @click="submitChat">Submit <BootstrapIcon icon="arrow-up-short" size="md" /></button>
      </div>
    </div>
  </section>
  <div v-else class="app-notice app-notice--warning agent-chat-disabled-notice" role="status">
    <strong>Agentic features are not enabled.</strong><br>
    Please contact your administrator or set up the required API key to use AI-powered chat features.
  </div>
</template>

<style scoped>
#inputArea {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  color: var(--text-primary);
  font-size: 15px;
  line-height: 1.65;
  background: var(--surface-page);
  padding-bottom: max(14px, env(safe-area-inset-bottom));
}

.thread {
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 24px 16px 8px;
  display: flex;
  flex-direction: column;
}

.welcome {
  width: min(100%, 480px);
  margin: auto;
  text-align: center;
  padding-bottom: 24px;
}

.welcome h1 {
  margin: 14px 0 6px;
  font-size: clamp(22px, 3vw, 29px);
  font-weight: 700;
  letter-spacing: -0.035em;
}

.welcome p {
  font-size: 14px;
  margin: 0 0 24px;
  color: var(--text-secondary);
}

.suggestion {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  margin-top: 9px;
  padding: 13px 16px;
  color: var(--text-primary);
  text-align: start;
  background: var(--surface-card);
  border: 1px solid var(--border-default);
  border-radius: 12px;
  font-size: 14px;
  font-weight: 500;
}

.suggestion span { flex: 1; }
.suggestion svg { color: var(--color-link); }
.suggestion svg:last-child { color: var(--text-secondary); }
.suggestion:hover, .suggestion:focus-visible {
  border-color: var(--border-focus);
  background: var(--surface-info-subtle);
}

.agent-chat-conversation {
  width: min(100%, 760px);
  margin-inline: auto;
}

.turn { margin-bottom: 20px; }

.user-message {
  width: fit-content;
  max-width: 90%;
  margin-inline-start: auto;
  padding: 10px 16px;
  background: var(--surface-selected);
  border-radius: 18px 18px 4px 18px;
}

.assistant-message {
  padding: 0 4px 6px;
  min-width: 0;
}

.agent-chat-message-author {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 13px;
  font-weight: 650;
  margin-bottom: 9px;
}

.assistant-message-content :deep(li:has(a)) {
  background: var(--surface-card);
  border: 1px solid var(--border-default);
  border-radius: 12px;
  padding: 12px 16px;
}

.assistant-message-content :deep(ul:has(> li > a)) {
  padding-left: 0;
  list-style: none;
}

.assistant-message-content :deep(li::marker) {
  font-size: 13px;
  color: var(--text-secondary);
}

.assistant-message-content :deep(li a) {
  font-weight: 600;
  text-decoration: none;
}

.assistant-message-content :deep(li a:hover) { text-decoration: underline; }

.composer {
  width: min(calc(100% - 28px), 768px);
  margin: 6px auto 0;
  border: 1px solid var(--border-control);
  background: var(--surface-control);
  border-radius: 18px;
  padding: 13px 14px 10px;
  box-shadow: 0 4px 16px var(--shadow-card-subtle-color);
}

.composer:focus-within {
  border-color: var(--border-focus);
  box-shadow: var(--shadow-focus-primary);
}

#chatTextarea {
  width: 100%;
  display: block;
  background: var(--color-transparent);
  color: var(--text-primary);
  border: 0;
  outline: none;
  padding: 0 2px;
  font: inherit;
  font-size: 16px;
  line-height: 1.4;
  resize: none;
}

.user-message-content {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.assistant-message-content {
  min-width: 0;
  overflow-wrap: anywhere;
}

.assistant-message-content :deep(> :first-child) {
  margin-top: 0;
}

.assistant-message-content :deep(> :last-child) {
  margin-bottom: 0;
}

.assistant-message-content :deep(a) {
  color: var(--color-link);
  overflow-wrap: anywhere;
}

.assistant-message-content :deep(a:hover),
.assistant-message-content :deep(a:focus-visible) {
  color: var(--color-link-hover);
}

.assistant-message-content :deep(h1),
.assistant-message-content :deep(h2),
.assistant-message-content :deep(h3),
.assistant-message-content :deep(h4),
.assistant-message-content :deep(h5),
.assistant-message-content :deep(h6) {
  margin: 1.25em 0 0.5em;
  color: var(--text-primary);
  font-weight: 700;
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.assistant-message-content :deep(h1) { font-size: 24px; }
.assistant-message-content :deep(h2) { font-size: 21px; }
.assistant-message-content :deep(h3) { font-size: 18px; }
.assistant-message-content :deep(h4) { font-size: 16px; }
.assistant-message-content :deep(h5) { font-size: 15px; }
.assistant-message-content :deep(h6) { font-size: 14px; }

.assistant-message-content :deep(p),
.assistant-message-content :deep(ul),
.assistant-message-content :deep(ol),
.assistant-message-content :deep(dl),
.assistant-message-content :deep(blockquote) {
  margin: 0 0 0.85em;
}

.assistant-message-content :deep(ul),
.assistant-message-content :deep(ol) {
  padding-inline-start: 1.4rem;
}

.assistant-message-content :deep(li + li) {
  margin-top: 0.75rem;
}

.assistant-message-content :deep(li > :last-child) {
  margin-bottom: 0;
}

.assistant-message-content :deep(blockquote) {
  padding-inline-start: 1rem;
  border-inline-start: 3px solid var(--border-default);
  color: var(--text-secondary);
}

.assistant-message-content :deep(pre) {
  max-width: 100%;
  margin: 1rem 0;
  padding: 0.75rem;
  overflow: auto;
  border: 1px solid var(--border-default);
  border-radius: 6px;
  background: var(--surface-card);
  white-space: pre;
}

.assistant-message-content :deep(code) {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
  font-size: 0.875em;
}

.assistant-message-content :deep(:not(pre) > code) {
  padding: 0.1em 0.3em;
  border-radius: 4px;
  background: var(--surface-card);
}

.assistant-message-content :deep(table) {
  display: block;
  width: max-content;
  max-width: 100%;
  margin: 1rem 0;
  overflow-x: auto;
  border-collapse: collapse;
}

.assistant-message-content :deep(th),
.assistant-message-content :deep(td) {
  padding: 0.5rem 0.65rem;
  border: 1px solid var(--border-default);
  text-align: start;
  vertical-align: top;
}

.loading-spinner {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--text-secondary);
  font-size: 14px;
}

.agent-chat-disabled-notice { margin: 24px 15px 0; }

.agent-chat-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 6px;
}

.agent-chat-button {
  display: inline-flex;
  gap: 6px;
  min-height: 38px;
  align-items: center;
  justify-content: center;
  padding: 0 14px;
  border: 0;
  border-radius: 12px;
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.agent-chat-button--primary {
  color: var(--text-inverted);
  background: var(--color-primary);
}

.agent-chat-button--primary:not(:disabled):hover { background: var(--color-primary-hover); }
.agent-chat-button--secondary { color: var(--text-secondary); background: var(--color-transparent); }
.agent-chat-button--secondary:not(:disabled):hover { background: var(--surface-hover); }
.agent-chat-button:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 2px; }
.agent-chat-button:disabled { cursor: not-allowed; opacity: 0.55; }
</style>

<script>
import { mapStores } from 'pinia';
import { useSelectionStore } from '../../store/selection.js';
import { useUiStore } from '../../store/ui.js';
import BootstrapIcon from '../shared/BootstrapIcon.vue';
import { triggerCrawl } from '../../api/crawl';
import { sendChatMessages } from '../../api/agent';

export default {
    components: { BootstrapIcon },
    computed: {
        ...mapStores(useSelectionStore, useUiStore)
    },
    name: "app-assistant",
    // This function initializes the conversation input, messages, and loading state.
    data() {
        return {
            chatInput: '',
            followLatest: true,
            suggestions: [
                { icon: 'clock', prompt: 'What did I miss in the last 24 hours?' },
                { icon: 'bookmark', prompt: 'Which saved stories are still unread?' },
                { icon: 'bar-chart-fill', prompt: 'Which topics do I open most often?' }
            ],
            messages: [],
            isLoading: false,
            conversationRequestId: 0,
            conversationAbortController: null,
            streamingStatus: 'Thinking…'
        };
    },
    watch: {
      'selectionStore.currentSelection.AssistantEnabled'(enabled) {
        if (!enabled) this.clearConversation();
      }
    },
    beforeUnmount() {
      this.invalidatePendingConversation();
    },
    methods: {
        askSuggestion(prompt) {
            this.chatInput = prompt;
            this.submitChat();
        },
        openLink(event) {
            const link = event.target.closest('a[href]');
            if (!link || !this.uiStore.openArticleLinksInNewTab || event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            window.open(link.href, '_blank', 'noopener,noreferrer');
        },
        trackScroll() {
            const thread = this.$refs.thread;
            this.followLatest = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 48;
        },
        revealLatest() {
            this.$nextTick(() => {
                const thread = this.$refs.thread;
                if (thread && this.followLatest) thread.scrollTop = thread.scrollHeight;
            });
        },
        retry() {
            const question = this.messages.at(-2).content;
            this.messages.splice(-2);
            const draft = this.chatInput;
            this.chatInput = question;
            this.submitChat();
            this.chatInput = draft;
        },
        async refreshAll(message) {
            message.confirmRefresh = false;
            message.content = 'Starting refresh…';
            try {
                const { data } = await triggerCrawl();
                message.content = data.reused ? 'A refresh is already running.' : 'Refresh started for all active feeds.';
            } catch {
                message.content = 'I couldn’t confirm the refresh. Check refresh history before trying again.';
            }
            message.historyContent = message.content;
        },
        // This function submits on plain Enter while preserving modified Enter for multiline input.
        handleChatEnter: function(event) {
            if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
            event.preventDefault();
            this.submitChat();
        },
        // This function submits non-empty user input and appends the assistant response.
        submitChat: function() {
            if (this.isLoading || !this.chatInput || !this.chatInput.trim()) return;

            const requestId = ++this.conversationRequestId;
            const inputMessage = { role: 'user', content: this.chatInput };
            this.messages.push(inputMessage);
            // Keep failed exchanges visible without replaying unanswered questions.
            const requestMessages = this.messages.filter((message, index) =>
              !message.failed && !this.messages[index + 1]?.failed);
            this.messages.push({ role: 'assistant', content: '' });
            // Stream through Vue's proxy so each text snapshot renders independently.
            const assistantMessage = this.messages.at(-1);
            this.chatInput = '';
            this.isLoading = true;
            this.followLatest = true;
            this.revealLatest();
            this.streamingStatus = 'Thinking…';
            this.conversationAbortController = new AbortController();

            // Stream sanitized snapshots into the placeholder assistant message.
            sendChatMessages(requestMessages, {
              signal: this.conversationAbortController.signal,
              onEvent: ({ event, data }) => {
                if (requestId !== this.conversationRequestId) return;
                if (event === 'text' || event === 'complete') {
                  assistantMessage.content = data.output;
                  this.revealLatest();
                } else if (event === 'confirm_refresh') {
                  assistantMessage.confirmRefresh = true;
                } else if (event === 'history') {
                  assistantMessage.historyContent = data.content;
                } else if (event === 'tool_status') {
                  const activities = {
                    current_time: 'Checking the date…',
                    categories: 'Checking your categories…',
                    category_details: 'Checking your categories…',
                    search_feed_by_name: 'Finding feeds and categories…',
                    feeds: 'Checking your subscriptions…',
                    get_article_content: 'Reading the full story…',
                    popular_tags: 'Finding your top topics…',
                    search_tag_by_keyword: 'Looking up tags…',
                    tags_opened_original_articles: 'Checking topics you opened…',
                    crawl: 'Preparing a refresh request…'
                  };
                  this.streamingStatus = data.status === 'started'
                    ? activities[data.name] ?? 'Searching your articles…'
                    : 'Writing your answer…';
                }
              }
            })
            .then(response => {
              if (requestId !== this.conversationRequestId) return;
              assistantMessage.content = response.data.output;
            })
            .catch(() => {
                if (requestId !== this.conversationRequestId) return;
                assistantMessage.failed = true;
                assistantMessage.content = 'I couldn’t finish that request. Please try again.';
            })
            .finally(() => {
                if (requestId === this.conversationRequestId) {
                  this.isLoading = false;
                  this.revealLatest();
                  this.conversationAbortController = null;
                }
            });
        },
        // This function makes every outstanding response obsolete and releases local loading state.
        invalidatePendingConversation: function() {
            this.conversationAbortController?.abort();
            this.conversationAbortController = null;
            this.conversationRequestId++;
            this.isLoading = false;
        },
        // This function clears all messages from the current conversation.
        clearConversation: function() {
            this.invalidatePendingConversation();
            this.messages = [];
        }
    }
};
</script>
