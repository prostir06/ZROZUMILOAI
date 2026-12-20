"""Add PostgreSQL pg_trgm GIN index on DocumentChunk.content for Ukrainian fuzzy search."""
from django.contrib.postgres.indexes import GinIndex
from django.db import migrations


def create_trgm_gin_index(apps, schema_editor):
    if schema_editor.connection.vendor != 'postgresql':
        return
    schema_editor.execute('CREATE EXTENSION IF NOT EXISTS pg_trgm;')
    schema_editor.execute("""
        CREATE INDEX IF NOT EXISTS chunk_content_trgm_gin_idx
        ON workspaces_documentchunk
        USING gin (content gin_trgm_ops);
    """)


def drop_trgm_gin_index(apps, schema_editor):
    if schema_editor.connection.vendor != 'postgresql':
        return
    schema_editor.execute('DROP INDEX IF EXISTS chunk_content_trgm_gin_idx;')


class Migration(migrations.Migration):

    dependencies = [
        ('workspaces', '0018_rag_golden_case'),
    ]

    operations = [
        migrations.SeparateDatabaseAndState(
            state_operations=[
                migrations.AddIndex(
                    model_name='documentchunk',
                    index=GinIndex(
                        fields=['content'],
                        opclasses=['gin_trgm_ops'],
                        name='chunk_content_trgm_gin_idx',
                    ),
                ),
            ],
            database_operations=[
                migrations.RunPython(
                    create_trgm_gin_index,
                    drop_trgm_gin_index,
                ),
            ],
        ),
    ]
