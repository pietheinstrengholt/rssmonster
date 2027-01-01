import { smartFolderPresentation } from '../../services/smartFolderPresentation.js';

// Both toolbar layouts consume the same selection and UI stores.
// Keep search interaction, option visibility and settings labels in the layout.
export const toolbarSelectionComputed = {
  // This computed field routes shared search changes through the store action contract.
  searchQuery: {
    get() {
      return this.uiStore.searchQuery;
    },
    set(value) {
      this.uiStore.setSearchQuery(value);
    }
  },
  // This function returns the currently active article selection from the store.
  currentSelection() {
    return this.selectionStore.currentSelection;
  },
  selectedSort() {
    const { search, sort } = this.currentSelection;
    return smartFolderPresentation(search, sort).sort;
  },
  // This function closes open toolbar menus when the active article view changes.
  selectionCloseKey() {
    const selection = this.currentSelection;
    return [selection.status, selection.viewMode, selection.sort, selection.grouping, selection.smartFolderId, selection.categoryId, selection.feedId].join(':');
  },
  // This function reports whether AI-powered toolbar options are available.
  isAIEnabled() {
    return this.currentSelection.AIEnabled;
  },
  // This function disables presentation controls whose values are owned by Briefing settings.
  briefingPresentationControlsDisabled() {
    return this.currentSelection.status === 'briefing' || this.currentSelection.smartFolderId != null;
  },
  // This function explains why Briefing presentation controls cannot be changed here.
  briefingPresentationDisabledTitle() {
    if (this.currentSelection.smartFolderId != null) return 'Sorting and grouping are managed by this Smart Folder.';
    return 'Briefing sorting and grouping are managed in Briefing settings.';
  },
  capitalize() {
    return function(s) {
      if (typeof s !== 'string') return '';
      return s.charAt(0).toUpperCase() + s.slice(1);
    };
  }
};

export const toolbarSelectionMethods = {
  // This function changes the grouping only when the value differs.
  setGrouping(value) {
    if (this.briefingPresentationControlsDisabled) return;
    if (this.selectionStore.currentSelection.grouping === value) {
      return;
    }
    this.selectionStore.setGrouping(value);
  },
  // This function updates the selected article status or reloads the current one.
  statusOpenedOriginal(status) {
    const currentSelection = this.selectionStore.currentSelection;
    if (status === currentSelection.status && currentSelection.smartFolderId === null) {
      this.$emit('forceReload');
    } else {
      this.selectionStore.setSelectedStatus(status);
    }
  },
  // This function updates the active article sort order.
  sortOpenedOriginal(sort) {
    if (this.briefingPresentationControlsDisabled) return;
    this.selectionStore.setSelectedSort(sort);
  }
};
