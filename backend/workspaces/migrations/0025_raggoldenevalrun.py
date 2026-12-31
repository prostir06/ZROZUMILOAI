# Generated manually for RagGoldenEvalRun history model.
from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ('workspaces', '0024_telegrambot_delivery_mode_and_session_index'),
    ]

    operations = [
        migrations.CreateModel(
            name='RagGoldenEvalRun',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('total', models.PositiveIntegerField(default=0)),
                ('passed', models.PositiveIntegerField(default=0)),
                ('hit_rate', models.FloatField(default=0.0)),
                ('mrr', models.FloatField(default=0.0)),
                ('avg_top_score', models.FloatField(default=0.0)),
                ('top_k', models.PositiveIntegerField(default=5)),
                ('vector_skipped_count', models.PositiveIntegerField(default=0)),
                ('elapsed_ms', models.PositiveIntegerField(default=0)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                (
                    'created_by',
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name='rag_golden_runs',
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
                (
                    'workspace',
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name='rag_golden_runs',
                        to='workspaces.workspace',
                    ),
                ),
            ],
            options={
                'verbose_name': 'Прогін Golden QA',
                'verbose_name_plural': 'Прогони Golden QA',
                'ordering': ('-created_at', '-id'),
                'indexes': [
                    models.Index(
                        fields=['workspace', '-created_at'],
                        name='workspaces__workspa_97e748_idx',
                    ),
                ],
            },
        ),
    ]
