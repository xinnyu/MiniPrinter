function choosePrinterImageState(globalData, currentState = {}) {
  const baseImagePath = globalData.editorBaseImagePath || globalData.currentImagePath || '';
  const displayImagePath = globalData.editedImagePath || baseImagePath;
  const editorDraft = globalData.editorDraft || null;
  const draftChanged = JSON.stringify(currentState.editorDraft || null) !== JSON.stringify(editorDraft);
  const currentNormalDisplayPath = currentState.isPreview
    ? displayPathForNormalMode(globalData, currentState.originalImagePath)
    : currentState.displayImagePath;

  return {
    baseImagePath,
    displayImagePath,
    editorDraft,
    changed: !!baseImagePath && (
      baseImagePath !== currentState.originalImagePath ||
      displayImagePath !== currentNormalDisplayPath ||
      draftChanged
    ),
  };
}

function createEditorCommitState(sourcePath, flattenedPath, draft) {
  return {
    currentImagePath: sourcePath,
    editorBaseImagePath: sourcePath,
    editedImagePath: flattenedPath,
    editorDraft: draft,
  };
}

function isFullCrop(crop, bounds) {
  if (!crop || !bounds) return false;
  return (
    Math.round(crop.x || 0) === 0 &&
    Math.round(crop.y || 0) === 0 &&
    Math.round(crop.width || 0) === Math.round(bounds.width || 0) &&
    Math.round(crop.height || 0) === Math.round(bounds.height || 0)
  );
}

function draftHasEdit(draft, bounds) {
  if (!draft) return false;
  return !(
    (draft.rotate || 0) === 0 &&
    (!draft.crop || isFullCrop(draft.crop, bounds)) &&
    (draft.brightness || 0) === 0 &&
    (draft.contrast || 0) === 0 &&
    (draft.saturation || 0) === 0 &&
    !(draft.filter || '') &&
    Array.isArray(draft.layers) &&
    draft.layers.length === 0
  );
}

function displayPathForNormalMode(globalData, baseImagePath) {
  return globalData.editedImagePath || baseImagePath || globalData.editorBaseImagePath || globalData.currentImagePath || '';
}

module.exports = {
  draftHasEdit,
  choosePrinterImageState,
  createEditorCommitState,
  displayPathForNormalMode,
};
