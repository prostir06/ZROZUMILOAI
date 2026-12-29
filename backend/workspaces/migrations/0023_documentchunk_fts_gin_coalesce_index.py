"""Rebuild PostgreSQL FTS GIN index with COALESCE(content, '') to match Django SearchVector."""
from django.db import migrations


def rebuild_fts_gin_index(apps, schema_editor):
    if schema_editor.connection.vendor != 'postgresql':
        return
    schema_editor.execute('DROP INDEX IF EXISTS chunk_content_fts_gin_idx;')
    schema_editor.execute("""
        CREATE INDEX IF NOT EXISTS chunk_content_fts_gin_idx
        ON workspaces_documentchunk
        USING gin (to_tsvector('simple', COALESCE(content, '')));
    """)


def restore_fts_gin_index(apps, schema_editor):
    if schema_editor.connection.vendor != 'postgresql':
        return
    schema_editor.execute('DROP INDEX IF EXISTS chunk_content_fts_gin_idx;')
    schema_editor.execute("""
        CREATE INDEX IF NOT EXISTS chunk_content_fts_gin_idx
        ON workspaces_documentchunk
        USING gin (to_tsvector('simple', content));
    """)


class Migration(migrations.Migration):

    dependencies = [
        ('workspaces', '0022_workspace_openai_api_key_workspace_openai_base_url_and_more'),
    ]

    operations = [
        migrations.RunPython(
            rebuild_fts_gin_index,
            restore_fts_gin_index,
        ),
    ]
