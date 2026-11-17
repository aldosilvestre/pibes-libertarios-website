#!/usr/bin/env node
// Extracts the assets embedded in the design artboard (base64 data URIs and
// inline SVG sprites) into real files used by the Astro site.
//
//   node scripts/extract-artboard-assets.mjs [path/to/artboard.html]
//
// It never prints the blobs; it only reports file names and sizes. The files it
// writes are committed, so this only needs to run again if the artboard changes.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = process.argv[2] ?? join(root, 'design/pibes-en-libertad/04-identidad-salta.html');
const html = readFileSync(source, 'utf8');

/** Returns the first capture group of `re` or fails loudly. */
function pick(re, what) {
  const match = html.match(re);
  if (!match) throw new Error(`Could not find ${what} in ${source}`);
  return match[1];
}

/** Returns every distinct base64 payload matched by `re`. */
function distinct(re) {
  return [...new Set([...html.matchAll(re)].map((m) => m[1]))];
}

function write(path, data) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
  console.log(`${relative(root, target)}  ${data.length.toLocaleString('en')} bytes`);
}

const b64 = '([A-Za-z0-9+/=]+)';

// Fonts: Montserrat Bold (TrueType) for headings, Montserrat Text (variable woff2) for body.
write('src/assets/fonts/montserrat-bold.ttf', Buffer.from(pick(new RegExp(`data:font/ttf;base64,${b64}`), 'Montserrat Bold'), 'base64'));
write('src/assets/fonts/montserrat-text-variable.woff2', Buffer.from(pick(new RegExp(`data:font/woff2;base64,${b64}`), 'Montserrat Text'), 'base64'));

// Lion mask (used as a CSS mask, repeated in the -webkit- and standard declarations).
const lion = distinct(new RegExp(`mask:url\\("data:image/png;base64,${b64}"\\)`, 'g'));
if (lion.length !== 1) throw new Error(`Expected one lion mask, found ${lion.length}`);
write('src/assets/brand/lion-mask.png', Buffer.from(lion[0], 'base64'));

// PL logo (the same PNG is repeated in header, hero, posts and footer).
const logos = distinct(new RegExp(`<img[^>]+src="data:image/png;base64,${b64}"`, 'g'));
if (logos.length !== 1) throw new Error(`Expected one PL logo, found ${logos.length}`);
write('src/assets/brand/pl-logo.png', Buffer.from(logos[0], 'base64'));

// Favicon (URL-encoded inline SVG).
write('public/favicon.svg', decodeURIComponent(pick(/<link rel="icon" href="data:image\/svg\+xml,([^"]+)"/, 'favicon')) + '\n');

// Icon sprite (WhatsApp, Telegram, Discord, Facebook, Instagram, TikTok, X, YouTube, Twitch, book).
const icons = [...html.matchAll(/<symbol id="i-[\s\S]*?<\/symbol>/g)].map((m) => m[0]);
if (icons.length === 0) throw new Error('No icon symbols found');
write('public/sprites/icons.svg', `<svg xmlns="http://www.w3.org/2000/svg">\n${icons.join('\n')}\n</svg>\n`);

// Gadsden snake symbol.
const gadsden = pick(/(<symbol id="gadsden"[\s\S]*?<\/symbol>)/, 'Gadsden symbol');
write('public/sprites/gadsden.svg', `<svg xmlns="http://www.w3.org/2000/svg"><defs>${gadsden}</defs></svg>\n`);
