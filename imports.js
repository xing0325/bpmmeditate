const {
  Plugin,
  Modal,
  Notice,
  MarkdownView,
  TFolder,
  TFile,
  PluginSettingTab,
  Setting,
  normalizePath,
} = require('obsidian')
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto')
