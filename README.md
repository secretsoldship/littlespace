# littlespace — private two-person feed

A minimal, Twitter-style shared feed for notes, links, images, and audio. Designed to deploy as a static GitHub Pages site, with Supabase handling authentication, database storage, and uploads.

## What it does

- Text posts and pasted URLs
- Image and audio uploads (up to 35 MB per file)
- New posts appear for both people through Supabase Realtime
- Email/password login with a persistent browser session
- Mobile-friendly, minimal interface
- Delete posts for both people

## 1. Create the backend

1. Create a free project at [Supabase](https://supabase.com/).
2. In **Project Settings → API**, copy the Project URL and `anon` / publishable key.
3. Open **SQL Editor** in Supabase.
4. Paste all of `supabase-setup.sql` and run it.
5. In **Authentication → Users**, create the account(s) you will use. You can create one shared email/password account for both people, or separate accounts.
6. In **Database → Publications**, make sure `public.posts` is included in `supabase_realtime` so the feed updates live.

## 2. Connect the site

Edit `config.js`:

```js
window.SUPABASE_URL = "https://YOUR-PROJECT.supabase.co";
window.SUPABASE_ANON_KEY = "YOUR-ANON-OR-PUBLISHABLE-KEY";
```

The anon/publishable key is intended to be used in browser code. Never put a Supabase `service_role` or secret key in this repository.

## 3. Publish on GitHub Pages

1. Create a new GitHub repository, for example `littlespace`.
2. Upload the contents of this folder to the repository root (not the containing folder).
3. In **Settings → Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`, then save.
4. Wait for GitHub Pages to publish. Your URL will look like `https://YOUR-USERNAME.github.io/littlespace/`.

## Privacy and security notes

- Posts require a signed-in Supabase user; the SQL policies block anonymous reads and writes.
- Both people can use one shared account if a single shared password is what you want. The browser remembers the session on that device, so you normally do not need to log in again.
- For stronger privacy, create two separate accounts and later restrict the database policies to those two user IDs. The starter policies allow any authenticated user in your Supabase project to access the feed, so do not enable public sign-ups.
- Uploaded files use a public storage bucket so images/audio can be displayed directly. Their URLs are not shown in the feed unless the signed-in app loads them, but anyone who obtains a file URL may be able to open it. Avoid uploading sensitive files.
- GitHub Pages is public hosting for the site code. Keep credentials out of the repo except the Supabase anon/publishable key. Never publish service-role keys or passwords.
- This is a small private feed, not end-to-end encrypted messaging.

## Customization

Change the title and wordmark in `index.html`, colors and spacing in `style.css`, and upload limits in the SQL and `app.js` if needed.
