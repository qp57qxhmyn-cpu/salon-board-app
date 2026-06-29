const elements = {
  form: document.querySelector("#loginForm"),
  usernameInput: document.querySelector("#usernameInput"),
  passwordInput: document.querySelector("#passwordInput"),
  loginButton: document.querySelector("#loginButton"),
  status: document.querySelector("#loginStatus"),
};

function setStatus(message, tone = "neutral") {
  elements.status.textContent = message;
  elements.status.dataset.tone = tone;
}

function setBusy(isBusy) {
  elements.loginButton.disabled = isBusy;
}

async function checkExistingSession() {
  const response = await fetch("/api/auth/session");
  if (response.ok) {
    window.location.assign("/");
  }
}

async function handleLogin(event) {
  event.preventDefault();
  setBusy(true);
  setStatus("ログインを確認しています...", "neutral");

  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: elements.usernameInput.value.trim(),
        password: elements.passwordInput.value,
      }),
    });
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "ログインに失敗しました。");
    }

    setStatus("ログインできました。スタッフサイトへ移動します。", "success");
    window.location.assign("/");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setBusy(false);
  }
}

elements.form.addEventListener("submit", handleLogin);
checkExistingSession().catch(() => {
  setStatus("", "neutral");
});
