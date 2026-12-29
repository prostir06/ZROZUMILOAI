"""Add composite index on WorkspaceChatLog(workspace, feedback)."""
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('chats', '0009_chat_is_pinned'),
    ]

    operations = [
        migrations.AddIndex(
            model_name='workspacechatlog',
            index=models.Index(
                fields=['workspace', 'feedback'],
                name='chats_works_workspa_f2a8b1_idx',
            ),
        ),
    ]
