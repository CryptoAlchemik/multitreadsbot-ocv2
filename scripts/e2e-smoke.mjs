// CI smoke against the dedicated Telegram test bot and test chat. Never targets production users.
// Needs TEST_BOT_TOKEN (secret), TEST_CHAT_ID and TEST_BOT_USERNAME (variables).
const { TEST_BOT_TOKEN: token, TEST_CHAT_ID: chatId, TEST_BOT_USERNAME: username } = process.env;
for (const [name, value] of Object.entries({ TEST_BOT_TOKEN: token, TEST_CHAT_ID: chatId, TEST_BOT_USERNAME: username })) {
  if (!value) {
    console.error(`missing ${name}`);
    process.exit(1);
  }
}

const call = async (method, payload) => {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload ?? {}),
  }).catch(() => {
    throw new Error(`${method} failed: Telegram API unreachable`);
  });
  const body = await res.json();
  if (!body.ok) throw new Error(`${method} failed: HTTP ${res.status} ${body.description ?? ""}`);
  return body.result;
};

const me = await call("getMe");
if (me.username !== username) throw new Error(`token belongs to @${me.username}, expected @${username}`);

const sent = await call("sendMessage", {
  chat_id: Number(chatId),
  text: `CI e2e smoke ${process.env.GITHUB_SHA ?? "local"}`,
});
console.log(`e2e ok: bot @${me.username} delivered message ${sent.message_id} to the test chat`);
