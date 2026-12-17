# DeepLX

[![GitHub Actions Workflow Status](https://img.shields.io/github/actions/workflow/status/un-ts/deeplx/ci.yml?branch=master)](https://github.com/un-ts/deeplx/actions/workflows/ci.yml?query=branch%3Amaster)
[![Codecov](https://img.shields.io/codecov/c/github/un-ts/deeplx.svg)](https://codecov.io/gh/un-ts/deeplx)
[![Codacy Grade](https://img.shields.io/codacy/grade/e3d752491a664d889c5bdfb6ffeb6cbb)](https://app.codacy.com/gh/un-ts/deeplx)
[![type-coverage](https://img.shields.io/badge/dynamic/json.svg?label=type-coverage&prefix=%E2%89%A5&suffix=%&query=$.typeCoverage.atLeast&uri=https%3A%2F%2Fraw.githubusercontent.com%2Frx-ts%2Fdeeplx%2Fmaster%2Fpackage.json)](https://github.com/plantain-00/type-coverage)
[![CodeRabbit Pull Request Reviews](https://img.shields.io/coderabbit/prs/github/un-ts/deeplx)](https://coderabbit.ai)
[![npm](https://img.shields.io/npm/v/deeplx.svg)](https://www.npmjs.com/package/deeplx)
[![GitHub Release](https://img.shields.io/github/release/un-ts/deeplx)](https://github.com/un-ts/deeplx/releases)

[![Conventional Commits](https://img.shields.io/badge/conventional%20commits-1.0.0-yellow.svg)](https://conventionalcommits.org)
[![Renovate enabled](https://img.shields.io/badge/renovate-enabled-brightgreen.svg)](https://renovatebot.com)
[![JavaScript Style Guide](https://img.shields.io/badge/code_style-standard-brightgreen.svg)](https://standardjs.com)
[![Code Style: Prettier](https://img.shields.io/badge/code_style-prettier-ff69b4.svg)](https://github.com/prettier/prettier)
[![changesets](https://img.shields.io/badge/maintained%20with-changesets-176de3.svg)](https://github.com/atlassian/changesets)

All in one for [`@deeplx/core`](https://github.com/un-ts/deeplx/blob/master/packages/@deeplx/core) and [`@deeplx/cli`](https://github.com/un-ts/deeplx/blob/master/packages/@deeplx/cli), a powerful and easy-to-use yet free DeepL API client for Node.js using [DeepL](https://www.deepl.com) by porting [OwO-Network/DeepLX](https://github.com/OwO-Network/DeepLX).

## TOC <!-- omit in toc -->

- [Online Service](#online-service)
- [Installation](#installation)
- [Usage](#usage)
  - [Supported languages](#supported-languages)
  - [Command line tool](#command-line-tool)
    - [Help](#help)
    - [Example 1](#example-1)
    - [Example 2](#example-2)
    - [Example 3](#example-3)
  - [Node library](#node-library)
    - [Example 1](#example-1-1)
    - [Example 2](#example-2-1)
    - [Batch translation](#batch-translation)
    - [Example 3](#example-3-1)
- [Sponsors and Backers](#sponsors-and-backers)
  - [Sponsors](#sponsors)
  - [Backers](#backers)
- [Changelog](#changelog)
- [License](#license)

## Online Service

<https://deeplx.vercel.app/translate>

## Installation

```sh
# npm
npm i deeplx

# pnpm
pnpm add deeplx

# yarn
yarn add deeplx

# or install `@deeplx/core` for only API usage, or install `@deeplx/cli` for only CLI usage
```

## Usage

### Supported languages

Currently the following languages are supported:

| Abbreviation | Language                 | Writing in own language |
| ------------ | ------------------------ | ----------------------- |
| AR           | Arabic                   | العربية                 |
| BG           | Bulgarian                | Български               |
| CS           | Czech                    | Česky                   |
| DA           | Danish                   | Dansk                   |
| DE           | German                   | Deutsch                 |
| DE-CH        | German (Swiss)           | Deutsch (Schweiz)       |
| EL           | Greek                    | Ελληνικά                |
| EN           | English                  | English                 |
| EN-GB        | English (British)        | English (British)       |
| EN-US        | English (American)       | English (American)      |
| ES           | Spanish                  | Español                 |
| ES-419       | Spanish (Latin American) | Español (Latinoamérica) |
| ET           | Estonian                 | Eesti                   |
| FI           | Finnish                  | Suomi                   |
| FR           | French                   | Français                |
| FR-CA        | French (Canadian)        | Français (Canada)       |
| HE           | Hebrew                   | עברית                   |
| HU           | Hungarian                | Magyar                  |
| ID           | Indonesian               | Bahasa Indonesia        |
| IT           | Italian                  | Italiano                |
| JA           | Japanese                 | 日本語                  |
| KO           | Korean                   | 한국어                  |
| LT           | Lithuanian               | Lietuvių                |
| LV           | Latvian                  | Latviešu                |
| NB           | Norwegian Bokmål         | Norsk bokmål            |
| NL           | Dutch                    | Nederlands              |
| PL           | Polish                   | Polski                  |
| PT           | Portuguese               | Português               |
| PT-BR        | Portuguese (Brazilian)   | Português (Brasil)      |
| PT-PT        | Portuguese (European)    | Português (Portugal)    |
| RO           | Romanian                 | Română                  |
| RU           | Russian                  | Русский                 |
| SK           | Slovak                   | Slovenčina              |
| SL           | Slovenian                | Slovenščina             |
| SV           | Swedish                  | Svenska                 |
| TR           | Turkish                  | Türkçe                  |
| UK           | Ukrainian                | Українська Мова         |
| VI           | Vietnamese               | Tiếng Việt              |
| ZH           | Chinese                  | 中文                    |
| ZH-HANS      | Chinese (Simplified)     | 简体中文                |
| ZH-HANT      | Chinese (Traditional)    | 繁体中文                |

You can either input the abbreviation or the language written in english.

### Command line tool

#### Help

```sh
deeplx -h
```

```console
Usage: deeplx [options]

The cli for
[\`@deeplx/core\`](https://github.com/un-ts/deeplx/blob/master/packages/@deeplx/core),
a powerful and easy-to-use yet free DeepL API client for Node.js using
[DeepL](https://www.deepl.com) by porting
[OwO-Network/DeepLX](https://github.com/OwO-Network/DeepLX).

Options:
  -V, --version          output the version number
  -s, --source <text>    Source language of your text
  -t, --target <text>    Target language of your desired text
  --text <text>          Text to be translated, repeatable: every value is a
                         segment of one batch
  -f, --file <path>      File to be translated, repeatable: every file is a
                         segment of one batch
  --dl-session <cookie>  DeepL Pro session cookie (dl_session) (env: DL_SESSION)
  --proxy <url>          Proxy URL for the request
  --skip-warm            Skip the warmup cookie fetch
  --cookie <value>       Provide cookies directly (skips warmup fetch)
  --concurrency <count>  How many chunks to send at once (default: 1; the
                         endpoint rate-limits bursts)
  -h, --help             display help for command
```

#### Example 1

This will translate a Spanish (`ES`) text into Russian (`RU`):

```sh
deeplx -t russian --text "¡Buenos días!"
```

```text
Доброе утро!
```

#### Example 2

This will translate the file (`test.txt`) text from Italian (`IT`) into Portuguese (`PT`):

```sh
deeplx -t PT -f test.txt
```

#### Example 3

Repeat `--text` (or `--file`) to translate several texts as one batch. One
translation is printed per segment, in the order they were given:

```sh
deeplx -t ZH --text "Hello world" --text "How are you?"
```

```text
你好，世界
你好吗？
```

The anonymous oneshot endpoint caps the **sum** of all `text` items at 1500
characters per request, so a longer batch is split into as few requests as that
limit allows — `deeplx` chunks by total length, never by segment count. Those requests go out one at a time by default; `--concurrency <count>` sends up to that many at once, which is faster on a long document but bursts an endpoint that rate-limits. A blank `--text` value is a segment too: it is answered with itself, so blank lines keep their place in the output. See
[`@deeplx/core`](../@deeplx/core/README.md#batch-translation) for the limit and
the chunking rule.

### Node library

#### Example 1

This will translate a Chinese (`ZH`) text into Dutch (`NL`):

```js
import { translate } from 'deeplx'

await translate('你好', 'NL')
```

```log
'Hallo'
```

#### Example 2

This will translate a `danish` text into `german`:

```js
import { translate } from 'deeplx'

await translate('Ring til mig!', 'german', 'danish')
```

```log
'Ruf mich an!'
```

#### Batch translation

`translate` also accepts an array of texts and sends them in a single request,
returning one translation per text, in the same order:

```js
import { translate } from 'deeplx'

const data = await translate(['Hello world', 'How are you?'], 'ZH', 'EN')

// ['你好，世界', '你好吗？']
```

The endpoint limits the **sum** of all texts to 1500 characters per request,
counted in UTF-16 code units (`texts.reduce((n, text) => n + text.length, 0) <=
MAX_FREE_TEXT_LENGTH`: a CJK character costs 1, an astral emoji 2). A batch over the limit makes the `translate` call throw the existing `413` error
(`translateByDeepLX` resolves to the same result), and `chunkByLength` packs the
segments into requests that stay within it. See
[`@deeplx/core`](../@deeplx/core/README.md#batch-translation) for the full batch
docs.

### Example 3

This will translate a text using a proxy and a DeepL Pro session cookie:

```js
import { translate } from 'deeplx'

await translate('Hello World', 'ZH', 'EN', {
  proxyUrl: 'http://127.0.0.1:7890',
  dlSession: 'your_dl_session_cookie',
})
```

```log
'你好，世界'
```

## Sponsors and Backers

[![Sponsors and Backers](https://raw.githubusercontent.com/1stG/static/master/sponsors.svg)](https://github.com/sponsors/JounQin)

### Sponsors

| 1stG                                                                                                                   | RxTS                                                                                                                   | UnTS                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [![1stG Open Collective sponsors](https://opencollective.com/1stG/organizations.svg)](https://opencollective.com/1stG) | [![RxTS Open Collective sponsors](https://opencollective.com/rxts/organizations.svg)](https://opencollective.com/rxts) | [![UnTS Open Collective sponsors](https://opencollective.com/unts/organizations.svg)](https://opencollective.com/unts) |

### Backers

| 1stG                                                                                                                | RxTS                                                                                                                | UnTS                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| [![1stG Open Collective backers](https://opencollective.com/1stG/individuals.svg)](https://opencollective.com/1stG) | [![RxTS Open Collective backers](https://opencollective.com/rxts/individuals.svg)](https://opencollective.com/rxts) | [![UnTS Open Collective backers](https://opencollective.com/unts/individuals.svg)](https://opencollective.com/unts) |

## Changelog

Detailed changes for each release are documented in [CHANGELOG.md](./CHANGELOG.md).

## License

[MIT][] © [JounQin][]@[1stG.me][]

[1stG.me]: https://www.1stG.me
[JounQin]: https://github.com/JounQin
[MIT]: http://opensource.org/licenses/MIT
