// Bundles src/ into the Chrome extension and a Tampermonkey userscript: node build.js
'use strict';
const fs = require('fs'), path = require('path');
const at = (...p) => path.join(__dirname, ...p);
const logo = `const GLUTTONY_LOGO = 'data:image/webp;base64,${fs.readFileSync(at('src', 'logo.webp')).toString('base64')}';`;
const code = ['brain.js', 'learn.js', 'hud.js', 'adapter.js'].map((f) => fs.readFileSync(at('src', f), 'utf8')).join('\n');
const { version, description, homepage_url: home } = JSON.parse(fs.readFileSync(at('extension', 'manifest.json'), 'utf8'));
const raw = `${home}/raw/main/dist/gluttony.user.js`;
const body = `(function () {\n${logo}\n${code}\n})();\n`;
fs.mkdirSync(at('dist'), { recursive: true });
fs.writeFileSync(at('extension', 'bot.js'), body);
fs.writeFileSync(at('dist', 'gluttony.user.js'), `// ==UserScript==
// @name         Gluttony - slither.io bot
// @namespace    ${home}
// @version      ${version}
// @description  ${description}
// @license      MIT
// @homepageURL  ${home}
// @supportURL   ${home}/issues
// @downloadURL  ${raw}
// @updateURL    ${raw}
// @match        *://slither.io/*
// @match        *://slither.com/io*
// @grant        none
// @run-at       document-idle
// ==/UserScript==
${body}`);
console.log('built v' + version);
