import { BlyamClient } from '@blyamcorp/blyam.js';

const bot = new BlyamClient({
  token: process.env.BLYAM_BOT_TOKEN,
  baseUrl: process.env.BLYAM_API_URL,
  gateway: {
    onError: error => console.error(error),
    onReady: ({ resumed }) => console.log(resumed ? 'Соединение восстановлено' : 'Бот в сети'),
  },
});

bot.gateway.on('INTERACTION_CREATE', async interaction => {
  if (interaction.type !== 'COMMAND' || interaction.command.name !== 'ping') return;
  await bot.rest.respondToInteraction(interaction.id, {
    type: 'MESSAGE',
    ephemeral: true,
    message: { content: 'Pong!' },
  });
});

await bot.rest.setCommands(
  [{ name: 'ping', description: 'Проверка связи с ботом' }],
  process.env.BLYAM_SERVER_ID || undefined,
);

process.once('SIGINT', () => bot.gateway.stop());
process.once('SIGTERM', () => bot.gateway.stop());
bot.gateway.start();
