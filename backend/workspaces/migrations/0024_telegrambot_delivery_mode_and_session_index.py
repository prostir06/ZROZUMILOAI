# Generated manually for Stage 2: TelegramBot delivery_mode/webhook_url + TelegramChatSession.updated_at index

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('workspaces', '0023_documentchunk_fts_gin_coalesce_index'),
    ]

    operations = [
        migrations.AddField(
            model_name='telegrambot',
            name='delivery_mode',
            field=models.CharField(
                choices=[('polling', 'Long Polling'), ('webhook', 'Webhook')],
                default='polling',
                max_length=16,
            ),
        ),
        migrations.AddField(
            model_name='telegrambot',
            name='webhook_url',
            field=models.URLField(blank=True, default='', max_length=500),
        ),
        migrations.AlterField(
            model_name='telegramchatsession',
            name='updated_at',
            field=models.DateTimeField(auto_now=True, db_index=True),
        ),
    ]
