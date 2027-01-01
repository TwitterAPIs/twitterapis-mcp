# @twitterapis/mcp

[![npm version](https://img.shields.io/npm/v/@twitterapis/mcp)](https://www.npmjs.com/package/@twitterapis/mcp)
[![npm downloads](https://img.shields.io/npm/dm/@twitterapis/mcp)](https://www.npmjs.com/package/@twitterapis/mcp)
[![license](https://img.shields.io/npm/l/@twitterapis/mcp)](./LICENSE)

@twitterapis/mcp is the official MCP server for TwitterAPIs, built for developers and AI agents that need Twitter / X data inside Claude, Cursor, Windsurf, VS Code or any MCP client, with no X developer account. Your agent can search tweets, read profiles, timelines, followers, threads and lists, and post, reply, like, retweet or follow from an X account you link. Most reads cost $0.0008 per call, about $0.04 per 1,000 tweets since a call returns about 20, and creating a tweet costs $0.0016. New accounts get $0.50 of free credit with no card. Every tool maps to one REST endpoint at api.twitterapis.com.

Install: `npx -y @twitterapis/mcp@latest` with `TWITTERAPIS_KEY` from https://www.twitterapis.com/signup

Hosted, sign in instead of pasting a key (Claude Code): `claude mcp add --transport http twitterapis https://api.twitterapis.com/mcp`

Website: https://www.twitterapis.com/mcp

## Quick start

No install needed. Run with `npx`. You need one thing: an API key (free $0.50 in credits, no card required): **[twitterapis.com/signup](https://www.twitterapis.com/signup)**.

## Setup

### Claude Desktop

Edit `claude_desktop_config.json` (Settings → Developer → Edit Config):

```json
{
  "mcpServers": {
    "twitterapis": {
      "command": "npx",
      "args": ["-y", "@twitterapis/mcp@latest"],
      "env": { "TWITTERAPIS_KEY": "YOUR_API_KEY" }
    }
  }
}
```

Restart Claude Desktop. The `twitter_*` tools appear in the tool picker.

### Cursor

`~/.cursor/mcp.json` (or Settings → MCP → Add New Server):

```json
{
  "mcpServers": {
    "twitterapis": {
      "command": "npx",
      "args": ["-y", "@twitterapis/mcp@latest"],
      "env": { "TWITTERAPIS_KEY": "YOUR_API_KEY" }
    }
  }
}
```

### Windsurf

`~/.codeium/windsurf/mcp_config.json`:

```json
{
  "mcpServers": {
    "twitterapis": {
      "command": "npx",
      "args": ["-y", "@twitterapis/mcp@latest"],
      "env": { "TWITTERAPIS_KEY": "YOUR_API_KEY" }
    }
  }
}
```

### VS Code (Copilot / agent mode)

`.vscode/mcp.json` in your workspace, or the user-level MCP settings:

```json
{
  "servers": {
    "twitterapis": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@twitterapis/mcp@latest"],
      "env": { "TWITTERAPIS_KEY": "YOUR_API_KEY" }
    }
  }
}
```

## Configuration

| Env var | Required | Default | Purpose |
|---|---|---|---|
| `TWITTERAPIS_KEY` | Yes | (none) | API key from [dashboard](https://www.twitterapis.com/dashboard) |
| `TWITTERAPIS_BASE_URL` | No | `https://api.twitterapis.com` | Override the API host |
| `TWITTERAPIS_TIMEOUT_MS` | No | `30000` | Per-request timeout in milliseconds |
| `TWITTERAPIS_TOOLS` | No | `reads,writes,monitoring` | Which groups of tools to load, separated by commas |

`TWITTERAPIS_TOOLS=reads` loads only the tools that read; `writes` are the ones that change something, including linking an X session; `monitoring` is the monitors, webhooks and stream users. The three feedback tools are always loaded. A name that is not one of the three stops the server with a message. Unset loads every tool.

## Tools

121 tools: 71 reads and 50 write actions. Most user endpoints accept `username` (handle without @) **or** `user_id` (`twitter_user_likes` and `twitter_user_tweets_complete` require `user_id`); tweet endpoints accept `id` **or** `url`; paginated endpoints return a `next_cursor` you pass back as `cursor` to get the next page (see [when a list is finished](#when-a-list-is-finished)). Every data read (except `twitter_audience_summary`, which always returns its full summary) also takes `fields` (comma-separated dotted paths to keep, e.g. `id,text,author.username`; pagination, error and completeness keys always survive: `next_cursor`, `cursor`, `has_more`, `count`, `error`, `message`, `reason`, `partial`, `incomplete`, `incomplete_reason`, `upstream_limit`, `complete`, `is_complete`, `stop_reason`, `pages_fetched`, `coverage`, `coverage_hint`, `timeline_end`, `paid_promotion_filter`, the quote envelope (`quote_count`, `quote_matched`, `source`, `search_query`, `product_used`, `top_fallback`, `requested_count`, `effective_count`) and the trend story's `story` and `posts_tab`; a named top-level field that matches nothing on a non-empty page is listed in `fields_unmatched`) and `compact` (`"1"` for a built-in preset of ids, text, counts and author basics), so a model paying per token can trim a page to what it will read. Some tools are free: [Pricing](#pricing) names them.

Public reads (search, profiles, tweets, followers, likes) work with just your API key. The **account-only** reads (bookmarks, DMs, home timeline, followers-you-know) and **most write actions** act AS an authenticated X account, so they need a session linked to your key first (returns HTTP 409 until then). Link a session either by registering your x.com cookies (`twitter_customer_session`) or by logging in with a username/password (`twitter_user_login`). Alternatively, pass **per-call inline credentials** on any of those tools (`auth_token` + `ct0`, with optional `proxy_url` / `user_agent`) to act AS that account for a single call without pre-registering a session, so one API key can act as many accounts. For write actions, set `proxy_url` to a residential proxy, since X soft-blocks writes that egress from datacenter IPs. Each write tool is annotated `readOnlyHint: false` and `destructiveHint: true`, so MCP clients can prompt before running it. The **monitoring** and **feedback** tools (see below) are the exception: they administer your twitterapis.com account, not an X session, so they need only your API key, no linked session and no inline credentials.

### Which one of two similar tools

- `twitter_user_followers` and `twitter_user_followers_v2`: the same accounts, fields, cursor and price. Use the first.
- `twitter_user_following` and `twitter_user_following_v2`: the same again. Use the first.
- `twitter_user_tweets` is one page; `twitter_user_tweets_complete` walks many pages in one call for the price of three and takes the numeric `user_id`. Use the second from the fourth page on.
- `twitter_tweet_replies` is one page; `twitter_tweet_replies_complete` walks every page in one call for the price of three. Use the second when you need all replies.

### Tools that change something

This server is not read-only. Of its 121 tools, 50 change something, all named here; the rest only read. Your client is told which is which (`readOnlyHint`, `destructiveHint`).

On X, as the account you link:

- **Post in public:** `twitter_create_tweet` posts a tweet, reply or quote. `twitter_retweet` reposts one and `twitter_unretweet` undoes it. `twitter_article_publish` publishes an article with a public tweet.
- **Schedule:** `twitter_scheduled_create` publishes by itself at the time you set. `twitter_scheduled_delete` cancels it.
- **Send a message:** `twitter_dm_send` sends a direct message to one person.
- **Like, save, pin:** `twitter_favorite_tweet` likes, `twitter_bookmark_tweet` bookmarks and `twitter_pin_tweet` pins a tweet, replacing the current pin. `twitter_unfavorite_tweet`, `twitter_unbookmark_tweet` and `twitter_unpin_tweet` undo them.
- **Follow:** `twitter_follow_user` follows an account and `twitter_unfollow_user` unfollows it.
- **Delete:** `twitter_delete_tweet` deletes a tweet, `twitter_draft_delete` a draft and `twitter_article_delete` an article with its tweet. None can be undone. `twitter_article_unpublish` turns an article back into a draft; its tweet stays.
- **Change your profile:** `twitter_update_profile` changes name, bio, location or link. `twitter_update_avatar` and `twitter_update_banner` replace the pictures, and X keeps no old copy.
- **Lists and communities:** `twitter_list_create` creates a List; `twitter_list_add_member` and `twitter_list_remove_member` change who is on it. `twitter_community_join`, `twitter_community_request_join` and `twitter_community_leave` join, ask to join and leave a community.
- **Private drafts and uploads:** `twitter_draft_create` and `twitter_draft_edit` save and replace a draft. `twitter_article_create`, `twitter_article_update_title`, `twitter_article_update_content` and `twitter_article_update_cover_media` write a draft article. `twitter_media_upload` uploads an image.
- **Ask Grok:** `twitter_grok_chat` and `twitter_grok_chat_submit` start a Grok chat on your account.

On your twitterapis.com account:

- **Log in:** `twitter_user_login` logs in to X with a username and password and stores the session with the service. `twitter_customer_session` stores cookies you supply. `twitter_customer_session_delete` deletes the stored session.
- **Monitors:** `twitter_monitor_create`, `twitter_monitor_update` and `twitter_monitor_delete` start, change and stop watching an account; `twitter_x_user_stream_add_user` and `twitter_x_user_stream_remove_user` start and stop it in another format.
- **Webhooks:** `twitter_monitor_webhook_create` and `twitter_monitor_webhook_delete` add and remove the address that receives posts. `twitter_monitor_webhook_test` and `twitter_monitor_webhook_redrive` send events to it.
- **Feedback:** `twitter_feedback_send` drafts, sends or discards a report to the twitterapis.com team.

**Cost:** no tool buys anything or moves money. Each priced call, reads included, uses your prepaid credit: see [Pricing](#pricing). Some are free, and Pricing names them.

**Feedback asks first:** the assistant offers, drafts a report only after you say yes, and sends it only when you name the draft; what is sent is the report's type, title, text and area, any evidence in it (the failing call's tool, endpoint, status and request id) and this package's version. The npm package fills in those call details and adds your client's name and version; the hosted server does neither. If a draft changes after you saw it, its id changes too, and the old id sends nothing.

### Reads

| Tool | What it does |
|---|---|
| `twitter_advanced_search` | Search tweets with X operators (`from:`, `min_faves:`, `since:`, `filter:links`, etc.) |
| `twitter_user_search` | Find user accounts by name or keyword |
| `twitter_user_info` | Full profile by handle (bio, counts, verification, location) |
| `twitter_user_info_by_id` | Full profile by numeric user id |
| `twitter_user_status` | Is an account alive, suspended, or deleted |
| `twitter_user_about` | A user's structured About object (category, professional/business labels, verification + identity-verification flags, joined date, and X's 'About this account' transparency panel) |
| `twitter_user_about_batch` | The same About object for up to 100 accounts in one call (usernames or user_ids), billed per account answered; for vetting a list by country or account history |
| `twitter_audience_summary` | Who an audience is: a country histogram and likely-bot share over a sample of up to 100 followers or retweeters |
| `twitter_user_affiliates` | Accounts affiliated with an organization profile |
| `twitter_check_follow_relationship` | Follow relationship between two accounts, by id or username (who follows whom) |
| `twitter_check_follow_relationship_batch` | One account against up to 100 others in one call, either direction (which of these accounts follow the brand) |
| `twitter_user_tweets` | A user's posts timeline: recent posts, with retweets and some replies |
| `twitter_user_tweets_and_replies` | A user's own posts on their Replies timeline, a different timeline from `twitter_user_tweets` |
| `twitter_user_tweets_complete` | A large batch of a user's tweet history per call (see [paging note](#paging-twitter_user_tweets_complete)) |
| `twitter_user_media` | Images and videos a user has posted |
| `twitter_user_mentions` | Recent public tweets mentioning a user |
| `twitter_user_likes` | Tweets a user has liked (public Likes tab) |
| `twitter_user_followers` | Accounts that follow a user |
| `twitter_user_following` | Accounts a user follows |
| `twitter_user_followers_v2` | The same as `twitter_user_followers`, under its v2 path |
| `twitter_user_following_v2` | The same as `twitter_user_following`, under its v2 path |
| `twitter_user_verified_followers` | A user's verified followers only |
| `twitter_followers_you_know` | Followers of a target that your authenticated account also follows |
| `twitter_tweet_detail` | Single tweet: text, author, metrics, media, quoted/reply context |
| `twitter_tweet_replies` | Replies to a tweet |
| `twitter_tweet_replies_complete` | Every reply under a tweet in one call, with `complete`, a `stop_reason` and a resume cursor |
| `twitter_tweet_thread` | Full author thread (connected tweet chain by same author), read forward from the tweet you pass, so pass the thread's first tweet |
| `twitter_tweet_retweeters` | Accounts that retweeted a tweet |
| `twitter_tweet_quotes` | Tweets that quote a tweet, with their text. Search-backed, so `count` is what search returned, not the tweet's true `quote_count` |
| `twitter_list_members` | Members of a Twitter/X List |
| `twitter_list_followers` | Accounts that follow a public List (a different set from its members) |
| `twitter_list_tweets` | Posts by a List's members, search-backed: filterable by `since` / `until` date, `include_replies`, and `product` (Latest / Top), no retweets |
| `twitter_list_timeline` | A List's native X feed: retweets and X's own ordering included, no filters, paging only |
| `twitter_home_timeline` | Your authenticated account's Home timeline _(session)_ |
| `twitter_bookmarks` | Your authenticated account's bookmarks _(session)_ |
| `twitter_blocking` | Accounts your authenticated account has blocked (your own list only) _(session)_ |
| `twitter_muting` | Accounts your authenticated account has muted (your own list only) _(session)_ |
| `twitter_bookmark_search` | Full-text search within your bookmarks _(session)_ |
| `twitter_bookmark_folders` | Your authenticated account's bookmark folders _(session)_ |
| `twitter_bookmark_folder_timeline` | Tweets inside one of your bookmark folders, by `folder_id` _(session)_ |
| `twitter_dm_list` | Your DM conversations (inbox), read-only. `xchat_status` marks each chat X may have moved to encrypted X Chat _(session)_ |
| `twitter_dm_conversation` | Messages in one DM conversation, read-only; pass the previous page's `min_entry_id` as `max_id` to page back _(session)_ |
| `twitter_spaces_info` | Metadata and participant roster for one X Space, live or ended (by Space `id`) |
| `twitter_community_search` | Find X Communities by keyword; the discovery step that produces the numeric id the rest of the community family needs |
| `twitter_community_info` | One X Community by numeric id: name, counts, join policy, rules, topic, banners, admin |
| `twitter_community_about` | A community's moderators and a member preview, each returned as a full user profile, not the reduced row `_members`/`_moderators` return |
| `twitter_community_members` | A community's member roster, each row carrying that member's `Admin` / `Moderator` / `Member` role |
| `twitter_community_moderators` | A community's moderators and admins, from its own upstream operation (not a filter over the roster) |
| `twitter_community_tweets` | A community's post timeline, with the pinned post returned as its own `pinned` field |
| `twitter_creator_commentary_video` | Who posts native video about a topic: one search page grouped by author and ranked by video posts, then median and total views, with up to three top post ids per creator |
| `twitter_grok_chat` | Ask X's own Grok, grounded in live X data, and get the answer plus the sources it cited |
| `twitter_grok_chat_submit` | Start the same Grok chat as a background job and get a job_id at once, for clients that stop waiting before a long answer |
| `twitter_grok_chat_result` | Read a submitted Grok chat by job_id: pending, the finished answer, or the error |
| `twitter_grok_config` | Whether the authenticated account can use Grok, and which models it may pick |
| `twitter_trends` | Current top trends for a location (by `country` or `woeid`) an X Explore tab (by `category`), or only the trends X labels Business and finance (`category=business_and_finance`) |
| `twitter_trends_locations` | Every location X has trends for, each with its WOEID |
| `twitter_trend_story` | One X Trending story by its id, even after it leaves Explore: headline, summary, topics and its top or latest posts |
| `twitter_account_me` | Your twitterapis.com account: credits, usage, email (free) |
| `twitter_account_payments` | Your twitterapis.com payment history (free) |
| `twitter_media_status` | Processing state of an uploaded `media_id`; an uploaded image has no processing step and is usable at once _(session)_ |
| `twitter_article_get` | Read a **published** article's full content via its announcement tweet id/url (public, no session) |
| `twitter_article_list` | List your own articles, filtered by `lifecycle` (`draft` or `published`) _(session)_ |

### Write actions _(require a linked X session)_

| Tool | What it does |
|---|---|
| `twitter_create_tweet` | Post a tweet; set `reply_to` to reply or `quote` to quote-tweet |
| `twitter_delete_tweet` | Delete one of your tweets (irreversible) |
| `twitter_favorite_tweet` / `twitter_unfavorite_tweet` | Like / unlike a tweet |
| `twitter_pin_tweet` / `twitter_unpin_tweet` | Pin one of your own tweets to the top of your profile (replaces any existing pinned post) / unpin it |
| `twitter_retweet` / `twitter_unretweet` | Retweet / undo retweet |
| `twitter_bookmark_tweet` / `twitter_unbookmark_tweet` | Bookmark / remove bookmark |
| `twitter_follow_user` / `twitter_unfollow_user` | Follow / unfollow a user by `user_id` or `username` (exactly one) |
| `twitter_dm_send` | Send an ordinary (unencrypted) Direct Message to a user by their numeric `recipient_id` |
| `twitter_list_create` | Create a Twitter/X List owned by your session (`name`, optional `description` / `is_private`) |
| `twitter_list_add_member` / `twitter_list_remove_member` | Add / remove one account on a List you own; `ok` says whether the write applied; `member_count` is information and can be null on a write that did |
| `twitter_community_join` / `twitter_community_leave` | Join / leave an X Community by numeric `community_id`. A community that needs moderator approval answers 409 `join_requires_approval` and nothing is submitted: ask with `twitter_community_request_join`. Refusals are not billed |
| `twitter_community_request_join` | Ask to join an X Community whose moderators approve new members. `status` `requested` is not membership: a moderator decides later, and a sent request cannot be withdrawn through this API |
| `twitter_media_upload` | Upload a base64 image, returns a `media_id` for `twitter_create_tweet` |
| `twitter_update_profile` | Change your own name, bio, location or link. A PARTIAL update: omitted fields keep their values, an empty string clears one |
| `twitter_update_avatar` | Replace your own profile picture. Takes base64 image bytes in `image`, not a URL and not a `media_id`. No undo, and X keeps no history |
| `twitter_update_banner` | Replace your own header image. Takes base64 image bytes in `banner`, not a URL and not a `media_id`. No undo, and X keeps no history |

**Encrypted X Chat.** From 1 January 2027, 00:00 UTC (31 December, 4 PM Pacific), X moves a one-to-one chat to encrypted X Chat when both accounts have X Chat set up. New messages in a moved chat are not in `twitter_dm_list` or `twitter_dm_conversation`, which still answer normally, so read these fields:

- `xchat_status`: `eligible` means both accounts have X Chat, so the chat may have moved; look in X's own Chat before deciding that nobody wrote. `not_eligible` means one account has none, so the chat stays here until that changes. `unknown` means a group chat, or that it could not be checked right now.
- `account_has_xchat` (on `twitter_dm_list`): `true`, `false` when X shows no setup, or `null` when it is not known, as with per-call cookies. With `true`, a chat missing from the list may have moved.
- `xchat_note`: the same warning in words, present when a chat is `eligible`.

With `fields`, name these to keep them. When X refuses a `twitter_dm_send` and both accounts have X Chat, the error can carry `xchat_status` and an `xchat_note` that says how to go on. A refused send is not billed. No tool takes an X Chat PIN or private key: do not give either to an assistant.

### Drafts and scheduled posts _(require a linked X session)_

A **draft** is private and never posts. A **scheduled** post **will publish publicly** at its `execute_at` unless you cancel it first. Both lists read only your own account.

| Tool | What it does |
|---|---|
| `twitter_draft_create` | Save a private draft on your account; nothing is posted |
| `twitter_draft_edit` | Replace one draft's contents by `id`; the fields you send become the draft |
| `twitter_draft_delete` | Delete a draft by `id`; it was never public, so nothing is retracted |
| `twitter_draft_list` | List your drafts, each with `text` and `thread_truncated` |
| `twitter_scheduled_create` | Schedule a post for a future `execute_at` in epoch **seconds**, not milliseconds |
| `twitter_scheduled_delete` | Cancel a pending scheduled post before it sends |
| `twitter_scheduled_list` | List your pending queue; `execute_at` comes back in epoch seconds |

Both list tools can return `partial: true`, which means X's answer was read but not fully understood. It is **not** the same as an empty list: on a clean read the flag is absent entirely, so an empty array with no `partial` means you genuinely have nothing queued or drafted.

### Articles _(X's long-form "Notes" feature; writes require a linked X session)_

| Tool | What it does |
|---|---|
| `twitter_article_create` | Start a new draft article, returns its `id` |
| `twitter_article_update_title` | Set a draft article's title (a published article answers 422 `article_published`, not billed) |
| `twitter_article_update_cover_media` | Attach an already-uploaded image as a draft article's cover (`media_id` from `twitter_media_upload`; a published article answers 422 `article_published`, not billed) |
| `twitter_article_update_content` | Replace a draft article's body (Draft.js `content_state` you build; a published article answers 422 `article_published`, not billed) |
| `twitter_article_publish` | Publish a draft, posting a **real public announcement tweet** (not fully reversible). Optional `caption` becomes the announcement post's text; `audience` and `reply_control` accept only `Everyone` |
| `twitter_article_unpublish` | Revert a published article to draft (leaves the announcement tweet up) |
| `twitter_article_delete` | Delete an article (draft: hard delete; published: unpublish + delete the announcement tweet), irreversible |

See also `twitter_article_get` and `twitter_article_list` above.

### Monitoring _(webhook delivery of new posts; free, not metered)_

Watch an X account for new posts and get them pushed to your own HTTPS endpoint, HMAC-signed, instead of polling. Register a webhook first, then create a monitor; every new post from a watched handle is delivered to every active webhook on your account (or a restricted subset via `webhook_ids`). Monitor/webhook CRUD is account administration, not a metered Twitter read, so every tool below is free.

| Tool | What it does |
|---|---|
| `twitter_monitor_create` | Start watching an X account (`handle`) for new posts |
| `twitter_monitor_list` | List every monitor on your account |
| `twitter_monitor_update` | Pause/resume a monitor or change its `webhook_ids` restriction |
| `twitter_monitor_delete` | Stop and remove a monitor (irreversible) |
| `twitter_monitor_health` | One monitor's status, degradation flag, poll interval, cursor position |
| `twitter_monitor_account_health` | Account-wide rollup: service status, active/paused monitor counts, 24h delivery outcome counts, one call |
| `twitter_monitor_deliveries` | Recent delivery events across every monitor, with detection + delivery latency |
| `twitter_x_user_stream_add_user` | Compat drop-in for `twitter_monitor_create` using an x_user_stream-shaped envelope |
| `twitter_x_user_stream_remove_user` | Compat drop-in for `twitter_monitor_delete` using an x_user_stream-shaped envelope |
| `twitter_x_user_stream_list_users` | Compat drop-in for `twitter_monitor_list` using an x_user_stream-shaped envelope |
| `twitter_monitor_webhook_create` | Register an HTTPS delivery URL; returns the HMAC signing secret **once** |
| `twitter_monitor_webhook_list` | List every webhook registered on your account, with its `status`: `active`, `paused` (a redrive resumes it, `paused_reason` says why) or `disabled` (register it again) |
| `twitter_monitor_webhook_delete` | Soft-delete a webhook by id (irreversible from the caller's side) |
| `twitter_monitor_webhook_test` | Send one signed test event to a webhook right now, synchronously |
| `twitter_monitor_webhook_redrive` | Replay deliveries that dead-lettered while your endpoint was down, oldest first, and resume a paused webhook |

### Feedback _(report a bug or a gap to the twitterapis.com team without leaving your session; free)_

When a call fails in a way that is not your key, credits, session or a rate limit, when you ask for something no tool covers, or when a result is plainly wrong, the assistant offers to write a report. Only if you say yes does it **draft** one (at most 10 drafts). With the npm package, drafts are a file on your machine: `~/.twitterapis/feedback-queue.json`, or the directory in `TWITTERAPIS_FEEDBACK_DIR`. With the hosted server, your drafts are kept on the twitterapis.com server, in a folder for your key or sign-in, and sending or discarding a draft removes it. Nothing is submitted to the team until you ask to review the queue and name the drafts to send; a draft that no list has shown in full is refused. API keys, bearer tokens, `auth_token` and `ct0` values, cookies and proxy logins are taken out of a report before it is stored and again before it is sent, and the answer says when that happened. Each report carries this package's version. With the npm package it also carries the last failing call's tool, endpoint, status and request id and your client's name; the hosted server does not know them and adds nothing else. Use `twitter_feedback_get` with the returned server id to see whether it was triaged, shipped or declined.

| Tool | What it does |
|---|---|
| `twitter_feedback_send` | `action: "draft"` (default) saves a report without submitting it; `"list"` shows each draft in full, exactly as it would be sent; `"send"` posts only the drafts you name to `POST /feedback`, and only after a list has shown them in full; `"discard"` drops them |
| `twitter_feedback_get` | Read a sent report's status (`new`, `triaged`, `shipped`, `declined`) and the team's response |
| `twitter_feedback_list` | List the reports this account has already sent, newest first, with `status`/`type` filters and a `cursor` to page |

### Session setup

Link an X account to your key once, so the account-only reads and write actions act as it (or pass per-call `auth_token`/`ct0` instead).

| Tool | What it does |
|---|---|
| `twitter_customer_session` | Register your x.com session cookies (`auth_token` + `ct0`) against your key. Free |
| `twitter_customer_session_status` | Read back the registered session without changing it: resolved account, live/dead status, timestamps, and which egress tier a write would use. Never returns the cookies. Free |
| `twitter_customer_session_delete` | Revoke that stored session, deleting your `auth_token` + `ct0` from the service. Idempotent and free |
| `twitter_user_login` | Log in with `username` + `password` (+ `totp_secret` for 2FA); stores the session against your key. Returns a confirmation, never the cookies |

## Playbooks and provenance

Besides tools, the server exposes MCP **resources**. A client lists them with `resources/list` and fetches one with `resources/read`, so nothing here costs context until it is asked for, and none of it costs credits.

### Playbooks

Short recipes an agent runs with the tools above.

| URI | What it covers |
|---|---|
| `playbook://launch-day-monitor` | Watching a launch in near real time: monitor and webhook setup before, true counts and amplifiers during, amplifier profiles after |
| `playbook://competitor-follower-outreach` | Turning another account's followers into a qualified list, then contacting them from your linked account |
| `playbook://account-audit` | A reproducible read of one account: identity, output mix, reach, engagement, and which numbers share an observation window |
| `playbook://link-x-account` | The linking sequence: read the current state, pick a route, the login's timing ceiling, the outcomes that need attention on x.com, and what a session unlocks |
| `playbook://residential-egress` | Outbound address control: the three places a proxy URL attaches, what a URL has to be, and how to read back which source is in force |

### Provenance

`provenance://tool/{tool_name}` returns, as JSON, where a row you already hold came from: the REST endpoint and method behind it, read or write, whether the call ran as your linked X account or on the API key alone, the per-call price, and the docs URL.

```
provenance://tool/twitter_advanced_search
```

```json
{
  "tool": "twitter_advanced_search",
  "endpoint": "GET /twitter/tweet/advanced_search",
  "kind": "read",
  "destructive": false,
  "served_by": "the API key alone (a public read, no linked account)",
  "cost": "$0.0008 per call",
  "docs": "https://docs.twitterapis.com/docs/reference/search/tweet-advanced-search"
}
```

Row-level upstream provenance (when the service read it from X, whether an upstream cache answered, which account read it) is not in any response this package receives, so it is absent rather than guessed.

### Blocked calls answer with the next steps

A call blocked on a missing key, a rejected key, an empty balance or a missing X session returns a structured payload (in `structuredContent` and appended to the text) carrying an ordered `steps` list, what resolving it `unlocks`, and, for the session case, the playbook URI and the outcomes a retry cannot fix.

## Usage examples

### Search for trending AI tweets

> "Find the most popular tweets about AI agents posted this week"

The agent calls `twitter_advanced_search` with:
```
query: "AI agents min_faves:200 since:2024-01-01"
product: "Top"
count: 20
```

### Pull a user's recent posts

> "Get the last 10 tweets from @sama"

The agent calls `twitter_user_tweets` with:
```
username: "sama"
count: 10
```

### Read a full thread

> "Get the full thread for this tweet: https://x.com/karpathy/status/1849....."

The agent calls `twitter_tweet_thread` with:
```
url: "https://x.com/karpathy/status/1849....."
```

The thread is read forward from the tweet you pass, so the URL should be the thread's first tweet. If you hold a later tweet, read its `conversation_id` with `twitter_tweet_detail` and pass that id instead; a later tweet returns only the tail.

### Paginate through followers

> "List the first 100 followers of @openai, then the next 100"

First call, `twitter_user_followers`: `{ username: "openai", count: 100 }`
Then, while `has_more` is `true`: `{ username: "openai", count: 100, cursor: "<next_cursor from previous response>" }`

### When a list is finished

A list has ended when `has_more` is `false`: `next_cursor` can stay set on the last page, for example on follow lists and `twitter_user_media`, so a loop that only checks the cursor may never end. `twitter_article_list`, `twitter_trend_story` and `twitter_feedback_list` send no `has_more`; there the end is a null `next_cursor` or a page with no rows.

### Paging `twitter_user_tweets_complete`

> "Pull @elonmusk's whole tweet history"

`twitter_user_tweets_complete` auto-paginates server-side and returns a large batch per call, but it does **not** guarantee the full history in one call. Read the result like this:

- **`next_cursor` is the completion signal on this tool, not `count`.** Non-null means the history is truncated and more remains. Null means this endpoint has no more, which is the whole history unless the response carries `timeline_end` (X's profile timeline ended, or repeated a page position) with a `coverage_hint` query for older posts. The response also carries `has_more`, the same signal as a boolean.
- **`max` is a minimum target, not a cap.** Pages arrive in whole chunks, so a response may hold up to one page (<=100) more than requested. Live behaviour: `max=10` returned 20, `max=50` returned 60, `max=150` returned 161, and omitting `max` (server default **200**) returned 201. Never assume `count === max`.
- **Each call also has a server-side wall-clock budget**, so a response can be truncated even when it returned fewer tweets than requested. That is the second reason `count` cannot tell you whether you are done.
- **Billing is a flat $0.0024 per call**, regardless of how many tweets come back, so fewer large calls cost less than many small ones.

To resume, pass the `next_cursor` straight back in as `cursor` and repeat until it comes back null:

First call, `twitter_user_tweets_complete`: `{ user_id: "44196397", max: 800 }`
Then, while `next_cursor` is non-null: `{ user_id: "44196397", max: 800, cursor: "<next_cursor from previous response>" }`

### Search pages that are not complete

`twitter_advanced_search` and `twitter_user_mentions` can return a page marked `incomplete: true`, with `incomplete_reason` `page_limit` (`sample` is the older name for it) or `upstream_soft_limit`. Such a page holds part of the matching posts, and fields it does not carry are null. For more, continue with `next_cursor` when there is one, or split the search into shorter time windows; `incomplete_hint`, when the API sends it, says the same. Pass `allow_incomplete: "false"` to never get a page marked incomplete: the call then ends in an unbilled 503 that states how long to wait. An empty page is still returned.

### Pages of own posts only

A `twitter_user_tweets` page normally holds posts, reposts and some of the account's replies. At busy times a page can hold the account's own posts only, at the same price. It then carries `coverage: "unknown"` and a `coverage_hint` that says how to get reposts too: call again later without `cursor`. Its `next_cursor` goes on with older posts on this tool only, not on `twitter_user_tweets_and_replies` or `twitter_user_tweets_complete`. Pass `allow_incomplete: "false"` to never get such a page: the call then ends in an unbilled 503 or 429 that states how long to wait.

### Monitor brand mentions

> "Show me recent tweets mentioning @twitterapis"

The agent calls `twitter_user_mentions` with:
```
username: "twitterapis"
count: 50
```

## Troubleshooting

**`HTTP 401 (invalid or missing API key)`** Check that `TWITTERAPIS_KEY` is set correctly in your MCP client config and matches the key shown in your [dashboard](https://www.twitterapis.com/dashboard).

**`HTTP 402 (insufficient credits)`** Top up at [twitterapis.com/dashboard](https://www.twitterapis.com/dashboard). Your first $0.50 is free at signup.

**`HTTP 403 (access forbidden)`** The account or tweet may be private/protected, or your plan does not include this endpoint.

**`HTTP 404 (not found)`** The user, tweet, or list may have been deleted, suspended, or the id/handle is wrong.

**`HTTP 429 (rate limited)`** or **`HTTP 503`** with `no_capacity`. A read waits the seconds the API asks for and tries again by itself, at most twice, when the call's own timeout still leaves the time such a read usually needs. Otherwise the error states the wait at once: retry after it. A slow answer can still run out of time after a wait; the timeout then names the refusal that came first. With the default 30 s, a search, a profile by id, a many-page read and a read as your linked account do not wait; with `TWITTERAPIS_TIMEOUT_MS=60000` they do, if your client allows a call that long. When the API gives none, the error says so. A longer `TWITTERAPIS_TIMEOUT_MS` does not raise a rate limit. A write is never sent again for you. The server you run locally (`npx`) sends at most 10 calls at once and queues the rest; the hosted server does not queue and does not wait.

**`HTTP 503 (temporarily unavailable)`** The error states the wait the same way. With `allow_incomplete: "false"` on a search it can also mean that only a page marked incomplete was available; that call is not billed.

**`HTTP 422`** X refused the write or did not confirm it, or no article was read. Not billed. The error says whether the same call can succeed later, or that the account should be checked first.

**`... does not take "x"` / `... needs a or b` / `... is not a numeric id`** The arguments were checked before anything was sent: an argument name the tool does not have, none of an either-or pair, or a value of the wrong shape. Nothing is charged.

**`Note: this page holds part of ...`** or **`Note: this answer ...`** The API marked the answer as not finished (`incomplete`, `partial`, `complete: false`, `is_complete: false`, `coverage`, `unfinished`). The note says what it holds and how to get the rest. The JSON is unchanged; the note is a second text block after it.

**`This write may have gone through`** A write timed out, lost its connection, or was cut off by the gateway (a 502, a 504, or the 503 of an API restart) before an answer came. Check the account before sending it again.

**`Request failed: timed out after 30000ms`** The default timeout is 30 s. If a call that worked is cut off on a slow connection, set `TWITTERAPIS_TIMEOUT_MS` to a higher value (e.g. `60000`). It does not help with `HTTP 429` or `HTTP 503`: wait the seconds those state.

**Tools do not appear in Claude / Cursor** Ensure `npx` is on your PATH and Node.js 18+ is installed (`node --version`). Check MCP client logs for startup errors.

## Pricing

Calls are billed to your twitterapis.com account, at the price each tool's description states. The standard rate is $0.0008 per call: nearly every read (search, profiles, timelines, followers, likes, lists, bookmarks, articles) and the simple write actions (like, pin, retweet, bookmark, follow, list membership and their undos, delete). At that rate 1,000 tweets cost about $0.04, since a call returns about 20 tweets. These are free: `twitter_account_me`, `twitter_account_payments`, the three feedback tools, every monitor, webhook and stream-user tool, `twitter_customer_session`, `twitter_customer_session_status`, `twitter_customer_session_delete` and `twitter_grok_config`. Every tool priced differently from the standard rate:

| Price | Tools |
|---|---|
| $0.0008 per billed item | `twitter_user_about_batch` (per account answered, so one 100-account call costs up to $0.08), `twitter_check_follow_relationship_batch` (per pair answered), `twitter_audience_summary` (per sample page plus per sampled account answered) |
| $0.0016 per call | Posting: `twitter_create_tweet`, `twitter_list_create`. DMs: `twitter_dm_send`, `twitter_dm_list`, `twitter_dm_conversation`. Profile: `twitter_update_profile`, `twitter_update_avatar`, `twitter_update_banner`. Drafts and scheduled posts, the two list reads included: `twitter_draft_create`, `twitter_draft_edit`, `twitter_draft_list`, `twitter_scheduled_create`, `twitter_scheduled_list`. Article edits: `twitter_article_create`, `twitter_article_update_title`, `twitter_article_update_cover_media`, `twitter_article_update_content`, `twitter_article_publish`, `twitter_article_unpublish` |
| $0.0024 per call | `twitter_user_tweets_complete`, `twitter_tweet_replies_complete` (flat per call, however many tweets or pages come back) |
| $0.004 per call | `twitter_tweet_thread`, `twitter_grok_chat` |
| $0.01 per call | `twitter_user_login` (logging in with a username and password) |

Starting a job with `twitter_grok_chat_submit` is free, and so is polling it. The Grok chat price is charged once, on the `twitter_grok_chat_result` poll that first delivers the finished answer, and a job that fails or is never collected costs nothing. Deleting a draft or a scheduled post, and reading, listing or deleting an article, stay at the standard $0.0008 per call. Your first $0.50 is free. See [twitterapis.com/pricing](https://www.twitterapis.com/pricing).

## Links

- Docs: [docs.twitterapis.com](https://docs.twitterapis.com)
- Dashboard / API keys: [twitterapis.com/dashboard](https://www.twitterapis.com/dashboard)
- Pricing: [twitterapis.com/pricing](https://www.twitterapis.com/pricing)
- REST API base URL (call it directly, without MCP): `https://api.twitterapis.com`

## FAQ

**Do I need an X developer account?** No. One TwitterAPIs key covers every tool.

**What do 1,000 tweets cost?** About $0.04. Standard reads bill $0.0008 per call and a call returns about 20 tweets.

**Can my agent post or send DMs?** Yes, from an X account you link to your key. Every tool that changes something is marked destructive, so your client can ask before running it.

**Is it read-only?** No. Most of the 71 read tools work with just your API key; 50 write actions (post, save or schedule a post, like, pin, retweet, follow, DM, media upload, profile name/bio/avatar/banner updates, List create/add member/remove member, community join/leave, article create/edit/publish/delete, monitor/webhook create/update/delete, feedback send) act as a linked X account or per-call inline credentials, except monitor/webhook CRUD and feedback, which are account administration and need only your API key.

**Which clients are supported?** Claude Desktop, Cursor, Windsurf, and VS Code (Copilot agent mode), or any Model Context Protocol client.

**How is it billed?** Per request. New keys start with $0.50 in free credits, no card required. See [pricing](https://www.twitterapis.com/pricing).

**Does it store my key or data?** The MCP server does not store your key; it forwards it on each call. It keeps the feedback drafts you agreed to: in a file on your machine with the npm package, on the twitterapis.com server with the hosted one. If you link an X account, the twitterapis.com service stores that session against your key until you call `twitter_customer_session_delete`.

## Maintainers

`src/tools.js` is **generated**. Do not edit it. The catalog is built at build time from two committed inputs:

- `test/openapi.snapshot.json`, a vendored copy of the published OpenAPI spec, which supplies the structure: which endpoints exist, which parameters each accepts, whether a parameter is required, and its type.
- `scripts/tools.overrides.mjs`, hand-authored, which supplies everything the spec cannot express: the tool and argument descriptions a model reads to decide how to call a tool, the cross-field rules ("provide exactly one of `username` or `user_id`"), the per-call credential arguments that travel as `x-*` headers, and the write / destructive / JSON-body flags. Each description's `Cost:` sentence and `Docs:` link are derived from the spec.

Descriptions state product facts only: what a tool returns, takes and costs. They never name another tool and never instruct the model; guidance on which tool to use when, how one tool's output feeds another, and when to draft feedback lives in the server instructions (`INSTRUCTIONS` in `src/server.js`). `test/description-compliance.mjs` enforces this on every tool and parameter description a client lists, in both the stdio and hosted modes.

The spec is vendored on purpose. Nothing is fetched at install time or at server boot, so the published package is a fixed artifact rather than one that depends on a hostname still answering.

```bash
npm run openapi:refresh   # re-vendor the spec, prints the route diff
npm run build             # regenerate src/tools.js
npm test                  # gates, incl. "src/tools.js matches the generator"
```

`npm test` fails if `src/tools.js` was hand-edited or left stale, if the catalog and the live spec disagree, if the tool list and this README disagree, or if a description carries a model instruction, another tool's name, or hidden text (`npm run check:description-compliance`).

## License

MIT
