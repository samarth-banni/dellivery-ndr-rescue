export class TelegramApi {
  private token: string;
  private fetcher: typeof fetch;
  constructor(token: string, fetcher: typeof fetch = fetch) {
    if (!token) throw new Error("Telegram bot token is required");
    this.token = token;
    this.fetcher = fetcher;
  }

  async sendMessage(chatId: string, text: string) {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await this.fetcher(`https://api.telegram.org/bot${this.token}/sendMessage`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: chatId, text }), signal: AbortSignal.timeout(12000)
        });
        const data = await response.json() as { ok?: boolean; parameters?: { retry_after?: number } };
        if (response.ok && data.ok) return;
        if (response.status < 500 && response.status !== 429) throw new Error("Telegram rejected sendMessage");
        const wait = Math.min(10000, Math.max(400 * 2 ** attempt, (data.parameters?.retry_after ?? 0) * 1000));
        await new Promise(resolve => setTimeout(resolve, wait));
        lastError = new Error("Telegram sendMessage temporarily failed");
      } catch (error) {
        lastError = error;
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 400 * 2 ** attempt));
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Telegram sendMessage failed");
  }
}
