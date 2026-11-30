import React from 'react';
import * as reactDom from 'react-dom';
import { Button, Icon, IconButton, Input, FormDialog } from './components.jsx';
import { ContextMenu, useContextMenu, menuAction, menuDivider } from './context-menu.jsx';
import { RemovalDialog } from './removal-dialog.jsx';
import { Select } from './select.jsx';
import { ShapePath } from './shape-tools.jsx';
import { NumberField } from './number-field.jsx';
import { CanvasTextInput, RichText } from './canvas-text-input.jsx';
import { TextFormatTools } from './text-format-tools.jsx';
import { loadTextFont, textFontFamily } from './font-face.js';
import { ElementEffects } from './element-effects.jsx';
import { useUiView } from './ui-view.js';
import { useImageImport, hasImageFiles } from './use-image-import.js';
import { useClipboardImagePaste } from './image-clipboard.js';

export const pptHostApi = Object.freeze({
  react: React, 'react-dom': {createPortal: reactDom.createPortal},
  './components.jsx': {Button, Icon, IconButton, Input, FormDialog},
  './context-menu.jsx': {ContextMenu, useContextMenu, menuAction, menuDivider},
  './removal-dialog.jsx': {RemovalDialog}, './select.jsx': {Select},
  './shape-tools.jsx': {ShapePath}, './number-field.jsx': {NumberField},
  './canvas-text-input.jsx': {CanvasTextInput, RichText},
  './text-format-tools.jsx': {TextFormatTools}, './font-face.js': {loadTextFont, textFontFamily},
  './element-effects.jsx': {ElementEffects}, './ui-view.js': {useUiView},
  './use-image-import.js': {useImageImport, hasImageFiles},
  './image-clipboard.js': {useClipboardImagePaste},
});
