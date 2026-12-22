(() => {
  const $ = (id) => document.getElementById(id);
  const loginView = $("loginView"), appView = $("appView");
  const configReady = window.SUPABASE_URL && window.SUPABASE_ANON_KEY &&
    !window.SUPABASE_URL.includes("YOUR_") && !window.SUPABASE_ANON_KEY.includes("YOUR_");

  let supabaseClient, selectedFile = null, selectedKind = null, currentUser = null;

  function showLogin(message = "") {
    loginView.classList.remove("hidden");
    appView.classList.add("hidden");
    $("loginError").textContent = message;
  }
  function showApp() {
    loginView.classList.add("hidden");
    appView.classList.remove("hidden");
  }
  function setStatus(ok, label) {
    $("connectionStatus").innerHTML = `<i style="background:${ok ? "#69a77a" : "#c18b48"}"></i> ${label}`;
  }
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  }
  function linkify(text) {
    const escaped = escapeHtml(text);
    return escaped.replace(/(https?:\/\/[^\s<]+)/g, url => {
      const clean = url.replace(/[),.!?]+$/, "");
      const tail = url.slice(clean.length);
      return `<a href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>${tail}`;
    });
  }
  function timeAgo(dateString) {
    const seconds = Math.max(0, Math.floor((Date.now() - new Date(dateString).getTime()) / 1000));
    if (seconds < 60) return "just now";
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
    return new Date(dateString).toLocaleDateString(undefined, {month:"short", day:"numeric"});
  }
  function clearFile() {
    selectedFile = null; selectedKind = null;
    $("imageInput").value = ""; $("audioInput").value = "";
    $("filePreview").classList.add("hidden");
    $("filePreview").innerHTML = ""; $("fileName").textContent = "";
  }
  function chooseFile(file, kind) {
    if (!file) return;
    const limit = 35 * 1024 * 1024;
    if (file.size > limit) {
      $("postError").textContent = "That file is over 35 MB. Try a smaller file.";
      return;
    }
    selectedFile = file; selectedKind = kind;
    $("filePreview").classList.remove("hidden");
    $("filePreview").innerHTML = `<span>${kind === "image" ? "▧" : "♫"} &nbsp;${escapeHtml(file.name)} · ${(file.size / 1024 / 1024).toFixed(1)} MB</span><button type="button" class="remove-file" aria-label="Remove file">×</button>`;
    $("filePreview").querySelector("button").addEventListener("click", clearFile);
    $("fileName").textContent = "1 attachment";
  }

  async function loadPosts() {
    setStatus(true, "syncing");
    const { data, error } = await supabaseClient.from("posts").select("*").order("created_at", {ascending:false}).limit(100);
    if (error) {
      setStatus(false, "connection issue");
      $("feed").innerHTML = `<div class="empty-state">Couldn't load posts. Check your Supabase setup and table policies.<br><br>${escapeHtml(error.message)}</div>`;
      return;
    }
    setStatus(true, "connected");
    $("postCount").textContent = `${data.length} ${data.length === 1 ? "post" : "posts"}`;
    if (!data.length) {
      $("feed").innerHTML = `<div class="empty-state">Nothing here yet.<br>Leave the first thing for the other person.</div>`;
      return;
    }
    $("feed").innerHTML = data.map(post => {
      let attachment = "";
      if (post.file_url && post.file_type === "image") attachment = `<img class="post-media" src="${escapeHtml(post.file_url)}" alt="${escapeHtml(post.file_name || "Shared image")}" loading="lazy">`;
      if (post.file_url && post.file_type === "audio") attachment = `<audio class="post-media" controls preload="none" src="${escapeHtml(post.file_url)}"></audio>`;
      const urls = (post.body || "").match(/https?:\/\/[^\s]+/g) || [];
      const linkCard = urls.length ? `<a class="post-link-card" href="${escapeHtml(urls[0])}" target="_blank" rel="noopener noreferrer">↗ &nbsp;${escapeHtml(urls[0])}</a>` : "";
      const mine = post.user_id === currentUser.id;
      const author = mine ? "You" : "Your person";
      const avatar = mine ? "Y" : "·";
      return `<article class="post" data-id="${post.id}">
        <div class="post-avatar">${avatar}</div>
        <div class="post-main">
          <div class="post-meta"><span class="post-author">${author}</span><span class="post-handle">@${mine ? "you" : "yourperson"}</span><time class="post-time" title="${new Date(post.created_at).toLocaleString()}">${timeAgo(post.created_at)}</time></div>
          ${post.body ? `<div class="post-text">${linkify(post.body)}</div>` : ""}
          ${attachment}${linkCard}
          <div class="post-footer"><button class="delete-button" data-delete="${post.id}" type="button">Delete</button></div>
        </div>
      </article>`;
    }).join("");
    document.querySelectorAll("[data-delete]").forEach(button => button.addEventListener("click", () => deletePost(button.dataset.delete)));
  }

  async function deletePost(id) {
    if (!confirm("Delete this post for both of you?")) return;
    const { error } = await supabaseClient.from("posts").delete().eq("id", id);
    if (error) alert(error.message);
    else loadPosts();
  }

  $("loginForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!configReady) return showLogin("Add your Supabase URL and anon key to config.js first.");
    const button = event.submitter; button.disabled = true; button.textContent = "Signing in…";
    const { error } = await supabaseClient.auth.signInWithPassword({
      email: $("email").value.trim(), password: $("password").value
    });
    button.disabled = false; button.textContent = "Enter";
    if (error) return showLogin(error.message);
  });

  $("logoutBtn").addEventListener("click", async () => {
    await supabaseClient.auth.signOut();
    showLogin();
  });

  $("imageInput").addEventListener("change", e => chooseFile(e.target.files[0], "image"));
  $("audioInput").addEventListener("change", e => chooseFile(e.target.files[0], "audio"));

  $("postForm").addEventListener("submit", async event => {
    event.preventDefault();
    const body = $("postText").value.trim();
    if (!body && !selectedFile) return;
    const button = $("postButton");
    button.disabled = true; button.textContent = "Posting…";
    $("postError").textContent = "";
    let fileUrl = null, fileName = null, fileType = null;
    try {
      if (selectedFile) {
        const safeName = selectedFile.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        const path = `${currentUser.id}/${crypto.randomUUID()}-${safeName}`;
        const { error: uploadError } = await supabaseClient.storage.from("post-files").upload(path, selectedFile, { upsert:false, contentType:selectedFile.type });
        if (uploadError) throw uploadError;
        const { data } = supabaseClient.storage.from("post-files").getPublicUrl(path);
        fileUrl = data.publicUrl; fileName = selectedFile.name; fileType = selectedKind;
      }
      const { error } = await supabaseClient.from("posts").insert({
        user_id: currentUser.id, body, file_url:fileUrl, file_name:fileName, file_type:fileType
      });
      if (error) throw error;
      $("postText").value = ""; clearFile(); await loadPosts();
    } catch (error) {
      $("postError").textContent = error.message || "Something went wrong.";
    } finally {
      button.disabled = false; button.innerHTML = 'Post <span>↗</span>';
    }
  });

  async function start() {
    if (!configReady || !window.supabase) {
      showLogin(!configReady ? "Setup needed: add your Supabase project URL and anon key to config.js." : "Could not load the Supabase client. Check your connection.");
      return;
    }
    supabaseClient = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY, {
      auth: { persistSession:true, autoRefreshToken:true, detectSessionInUrl:true }
    });
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (session) {
      currentUser = session.user; showApp(); await loadPosts();
    } else showLogin();
    supabaseClient.auth.onAuthStateChange(async (_event, sessionNow) => {
      if (sessionNow) {
        currentUser = sessionNow.user; showApp();
        // Avoid doing Supabase work directly inside the auth callback.
        setTimeout(() => loadPosts(), 0);
      } else {
        currentUser = null; showLogin();
      }
    });
    // Refresh the feed when another person posts, deletes, or updates.
    supabaseClient.channel("shared-feed")
      .on("postgres_changes", {event:"*", schema:"public", table:"posts"}, () => loadPosts())
      .subscribe();
  }
  start();
})();
