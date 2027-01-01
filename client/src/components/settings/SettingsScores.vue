<template>
  <div class="scores-settings settings-page">
    <!-- Info text -->
    <section class="settings-insight-card settings-insight-card--stacked scores-intro-card" aria-labelledby="scores-intro-title">
      <div class="settings-insight-header scores-intro-heading">
        <span class="settings-insight-icon" aria-hidden="true">
          <BootstrapIcon icon="bar-chart-fill" />
        </span>
        <div>
          <p class="settings-page-eyebrow">Settings — Scores</p>
          <h3 id="scores-intro-title">About AI Content Scoring</h3>
          <p>RSSMonster analyzes new articles to help you keep your reading feed useful and focused.</p>
        </div>
      </div>

      <details class="scores-intro-details">
        <summary>Learn how scores work</summary>
        <div class="scores-explanation-grid">
          <article v-for="score in scoreTypes" :key="score.key" class="scores-explanation">
            <span class="scores-icon-tile" :class="score.iconClass" aria-hidden="true">
              <BootstrapIcon :icon="score.icon" />
            </span>
            <div>
              <h4>{{ score.title }}</h4>
              <p>{{ score.explanation }}</p>
            </div>
          </article>
        </div>

        <div class="scores-info-row scores-info-row--filtering">
          <BootstrapIcon icon="funnel" aria-hidden="true" />
          <p><strong>Filtering:</strong> Score filters hide articles below your thresholds. Articles waiting for analysis, being analyzed, or with failed analysis are exempt, except for scores set by Actions. Set a threshold to 0 to turn that filter off.</p>
        </div>
        <div class="scores-info-row">
          <BootstrapIcon icon="key" aria-hidden="true" />
          <p><strong>Requirements:</strong> Article scoring uses the configured inference service with local models or a compatible remote provider. OpenAI is not required. Administrators can check availability in AI / Inference.</p>
        </div>
        <div class="scores-info-row">
          <BootstrapIcon icon="bar-chart-fill" aria-hidden="true" />
          <p><strong>Fallback scores:</strong> New articles start with component scores of 70. These defaults are not an AI assessment. Actions can override Writing quality and Ad-free content. An unchanged all-70 fallback does not display an Overall quality badge.</p>
        </div>
        <div class="scores-info-row">
          <BootstrapIcon icon="info-circle" aria-hidden="true" />
          <p><strong>Unavailable analysis:</strong> Scores and inferred tags stay hidden while an article waits for analysis, is being analyzed, or has failed analysis. This is separate from using fallback scores when analysis is skipped.</p>
        </div>
      </details>
    </section>

    <section class="scores-threshold-section settings-panel" aria-labelledby="scores-threshold-title">
      <div class="scores-threshold-heading">
        <div>
          <h3 id="scores-threshold-title">Score Thresholds</h3>
          <p>Choose the minimum score an article must have to remain in your feed.</p>
        </div>
        <button type="button" class="scores-reset-button app-button app-button--outline-secondary app-button--compact settings-control settings-control--compact" :disabled="saving" @click="resetToDefaults">
          <BootstrapIcon icon="arrow-counterclockwise" aria-hidden="true" />
          Reset to Defaults
        </button>
      </div>

      <p>Overall quality is scored out of 100: 50% writing quality, 25% tone, and 25% ad-free content. It matches the Overall quality badge and Smart Folder filter. Search expressions use 0–1: <code>quality:>=0.75</code> means at least 75/100. Source trust contributes separately to Quality &amp; source trust sorting. Articles awaiting analysis remain visible.</p>
      <component v-for="group in thresholdGroups" :key="group.label" :is="group.advanced ? 'details' : 'div'" class="scores-threshold-list" :open="group.advanced && advancedInitiallyOpen ? true : undefined">
        <summary v-if="group.advanced">Advanced — component thresholds</summary>
        <p v-if="group.advanced">These additional filters apply alongside Overall quality. Set each to 0 to turn it off.</p>
        <div v-for="score in group.scores" :key="score.key" class="scores-threshold-row">
          <span class="scores-icon-tile" :class="score.iconClass" aria-hidden="true">
            <BootstrapIcon :icon="score.icon" />
          </span>
          <div class="scores-threshold-details">
            <label :for="score.inputId">{{ score.title }} Threshold</label>
            <p>{{ score.thresholdDescription }}</p>
          </div>
          <input
            :disabled="saving"
            :id="score.inputId"
            class="scores-range-input"
            type="range"
            min="0"
            max="100"
            step="1"
            :value="scoreValue(score.key)"
            @input="setScoreValue(score.key, $event.target.value)"
          />
          <input
            :disabled="saving"
            class="scores-value-input settings-control"
            type="number"
            min="0"
            max="100"
            step="1"
            :value="scoreValue(score.key)"
            :aria-label="`${score.title} threshold value`"
            @input="setScoreValue(score.key, $event.target.value)"
          />
        </div>
      </component>
    </section>

    <InlineActionError v-if="saveError" :message="saveError" :busy="saving" @retry="save" />
    <div class="settings-action-footer">
      <button class="app-button app-button--primary scores-save-button" type="button" :disabled="saving" @click="save">
        Save Changes
      </button>
    </div>
  </div>
</template>

<style scoped>
.scores-intro-heading h3,
.scores-threshold-heading h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: 20px;
  font-weight: 700;
}

.scores-intro-heading p:not(.settings-page-eyebrow),
.scores-threshold-heading p,
.scores-explanation p,
.scores-threshold-details p {
  color: var(--text-muted);
}

.scores-intro-heading p:not(.settings-page-eyebrow) {
  max-width: 640px;
  margin: 6px 0 0;
  font-size: 14px;
}

.scores-intro-details {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--settings-info-border);
}

.scores-intro-details summary {
  width: fit-content;
  color: var(--settings-info-text);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}

.scores-intro-details summary:focus-visible {
  outline: var(--focus-ring-width) solid var(--focus-ring-color);
  outline-offset: var(--focus-ring-offset);
}

.scores-explanation-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  margin-top: 16px;
}

.scores-explanation {
  display: flex;
  gap: 12px;
  padding: 16px;
  background: var(--surface-card);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-panel);
}

.scores-explanation h4 {
  margin: 1px 0 5px;
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 700;
}

.scores-explanation p {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
}

.scores-icon-tile {
  display: inline-flex;
  width: 36px;
  height: 36px;
  flex: 0 0 36px;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-control);
  font-size: 17px;
}

.scores-icon-tile--advertisement { background: var(--settings-orange-bg); color: var(--settings-orange-text); }
.scores-icon-tile--tone { background: var(--badge-tone-bg); color: var(--badge-tone-text); }
.scores-icon-tile--quality { background: var(--badge-quality-bg); color: var(--badge-quality-text); }

.scores-info-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--settings-info-border);
  color: var(--settings-info-text);
}

.scores-info-row p {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
}

.scores-info-row--filtering .bi {
  transform: translateY(2px);
}

.scores-threshold-section {
  margin-top: 24px;
  overflow: hidden;
}

.scores-threshold-section > p,
.scores-threshold-list > p {
  margin: 16px 24px;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.5;
}

.scores-threshold-list > summary {
  padding: 16px 24px;
  border-top: 1px solid var(--border-subtle);
  color: var(--text-primary);
  font-weight: 600;
  cursor: pointer;
}

.scores-threshold-list > summary:focus-visible {
  outline: var(--focus-ring-width) solid var(--focus-ring-color);
  outline-offset: calc(-1 * var(--focus-ring-width));
}

.scores-threshold-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 22px 24px;
  border-bottom: 1px solid var(--border-subtle);
}

.scores-threshold-heading p {
  margin: 5px 0 0;
  font-size: 13px;
}

.scores-reset-button {
  flex: 0 0 auto;
  font-weight: 600;
}

.scores-reset-button:hover {
  background: var(--settings-neutral-bg);
  color: var(--text-primary);
}

.scores-threshold-row {
  display: grid;
  grid-template-columns: 36px minmax(190px, 1fr) minmax(180px, 1.2fr) 74px;
  align-items: center;
  gap: 18px;
  padding: 20px 24px;
}

.scores-threshold-row + .scores-threshold-row {
  border-top: 1px solid var(--border-subtle);
}

.scores-threshold-details label {
  display: block;
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 700;
}

.scores-threshold-details p {
  margin: 3px 0 0;
  font-size: 12px;
  line-height: 1.4;
}

.scores-range-input {
  width: 100%;
  accent-color: var(--color-primary);
  cursor: pointer;
}

.scores-value-input {
  width: 74px;
  padding: 0 9px;
  background: var(--bg-input);
  border: 1px solid var(--border-control);
  border-radius: var(--radius-control);
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 700;
  text-align: center;
}

.scores-value-input:focus,
.scores-reset-button:focus-visible {
  outline: 0;
  border-color: var(--border-focus);
  box-shadow: var(--shadow-focus-primary);
}

.scores-save-button {
  min-height: var(--control-height-default);
}

:global(:root[data-theme='dark'] .scores-explanation),
:global(:root[data-theme='dark'] .scores-threshold-section) {
  background: var(--bg-modal);
  border-color: var(--border-default);
}

:global(:root[data-theme='dark']) .scores-threshold-heading,
:global(:root[data-theme='dark']) .scores-threshold-row + .scores-threshold-row {
  border-color: var(--border-default);
}

:global(:root[data-theme='dark']) .scores-info-row {
  border-color: var(--border-default);
}

@media (max-width: 879px) {
  .scores-explanation-grid {
    grid-template-columns: 1fr;
  }

  .scores-threshold-heading {
    align-items: flex-start;
    flex-direction: column;
    padding: 20px;
  }

  .scores-threshold-row {
    grid-template-columns: 36px 1fr;
    gap: 12px;
    padding: 18px 20px;
  }

  .scores-range-input,
  .scores-value-input {
    grid-column: 2;
  }
}

.settings-portrait .scores-threshold-section { display: flex; flex-direction: column; margin-top: 0; }
.settings-portrait .scores-threshold-section > p { order: 1; margin: 14px; }
.settings-portrait .scores-threshold-heading { padding: 14px; gap: 10px; }
.settings-portrait .scores-threshold-row { grid-template-columns: 36px minmax(0, 1fr) 64px; padding: 14px; gap: 10px; }
.settings-portrait .scores-threshold-details { grid-column: 2 / -1; }
.settings-portrait .scores-range-input { grid-column: 1 / 3; }
.settings-portrait .scores-value-input { grid-column: 3; width: 100%; }
</style>

<script>
import InlineActionError from '../shared/InlineActionError.vue';
import { mapStores } from 'pinia';
import { useSelectionStore } from '../../store/selection.js';
import { saveSettings } from '../../api/settings';

export default {
  components: { InlineActionError },
  computed: {
    ...mapStores(useSelectionStore),
    hasComponentThresholds() {
      return this.advertisementScore > 0 || this.toneScore > 0 || this.qualityScore > 0;
    },
    thresholdGroups() {
      return [
        { label: 'Overall quality', scores: [{ key: 'overallQualityScore', inputId: 'overallQualityScore', title: 'Overall quality', icon: 'gem', iconClass: 'scores-icon-tile--quality', thresholdDescription: 'Minimum overall quality, out of 100. Set to 0 to turn off this filter.' }] },
        { label: 'Advanced', advanced: true, scores: this.scoreTypes }
      ];
    }
  },
  emits: ['close', 'saved', 'forceReload'],
  data() {
    return {
        saveError: '',
        saving: false,
        advancedInitiallyOpen: false,
        advertisementScore: 0,
        toneScore: 0,
        qualityScore: 0,
        overallQualityScore: 0,
        scoreOptions: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
        defaultScores: {
          advertisementScore: 0,
          toneScore: 0,
          qualityScore: 0,
          overallQualityScore: 0
        },
        scoreTypes: [
          {
            key: 'advertisementScore',
            inputId: 'adScore',
            title: 'Ad-free content',
            icon: 'megaphone',
            iconClass: 'scores-icon-tile--advertisement',
            explanation: 'Measures how free content is from promotion, from heavy marketing or spam at 0 to editorial and ad-free at 100.',
            thresholdDescription: 'Higher values require articles to be more ad-free.'
          },
          {
            key: 'toneScore',
            inputId: 'toneScore',
            title: 'Tone',
            icon: 'emoji-smile',
            iconClass: 'scores-icon-tile--tone',
            explanation: 'Measures emotional neutrality and tone quality, from poor at 0 to excellent at 100.',
            thresholdDescription: 'Higher values require articles to have a better tone.'
          },
          {
            key: 'qualityScore',
            inputId: 'qualityScore',
            title: 'Writing quality',
            icon: 'gem',
            iconClass: 'scores-icon-tile--quality',
            explanation: 'Measures writing and informational quality, from shallow or clickbait content at 0 to in-depth and relevant at 100.',
            thresholdDescription: 'Higher values require articles to be more in-depth and relevant.'
          }
        ]
    };
  },
  created() {
    // Initialize threshold controls from store currentSelection values
    const sel = this.selectionStore.currentSelection || {};
    this.overallQualityScore = sel.minOverallQualityScore ?? 0;
    if (typeof sel.minAdvertisementScore !== 'undefined') {
        this.advertisementScore = sel.minAdvertisementScore;
    }
    if (typeof sel.minToneScore !== 'undefined') {
        this.toneScore = sel.minToneScore;
    }
    if (typeof sel.minQualityScore !== 'undefined') {
        this.qualityScore = sel.minQualityScore;
    }
    this.advancedInitiallyOpen = this.hasComponentThresholds;
  },
  methods: {
    scoreValue(key) {
      return this[key];
    },
    setScoreValue(key, value) {
      const parsedValue = Number(value);
      if (Number.isNaN(parsedValue)) return;

      this[key] = Math.max(0, Math.min(100, parsedValue));
    },
    resetToDefaults() {
      Object.assign(this, this.defaultScores);
    },
    async save() {
      if (this.saving) return;
      const sessionId = this.selectionStore.selectionSessionId;
      this.saving = true;
      try {
        await saveSettings({
            minAdvertisementScore: this.advertisementScore,
            minToneScore: this.toneScore,
            minOverallQualityScore: this.overallQualityScore,
            minQualityScore: this.qualityScore
        });
        if (sessionId !== this.selectionStore.selectionSessionId) return;
        // Update store currentSelection before closing
        this.selectionStore.setMinAdvertisementScore(this.advertisementScore);
        this.selectionStore.setMinToneScore(this.toneScore);
        this.selectionStore.setMinQualityScore(this.qualityScore);
        this.selectionStore.setMinOverallQualityScore(this.overallQualityScore);
        this.saveError = '';
        this.$emit('forceReload');
        this.$emit('close');
      } catch (error) {
          console.error('Error saving article score settings:', error);
          this.saveError = 'Score settings weren’t saved. Your changes are still here. Try again.';
      } finally {
        this.saving = false;
      }
    }
  }
};
</script>
