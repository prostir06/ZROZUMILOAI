"""Add UniqueConstraint on DocumentChunk(document, chunk_index) for idempotent ingestion."""
from django.db import migrations, models


def create_unique_doc_chunk_index(apps, schema_editor):
    # Дедуплікація можливих дублікатів (document_id, chunk_index) перед створенням UNIQUE індексу.
    schema_editor.execute(
        'DELETE FROM workspaces_documentchunk '
        'WHERE id NOT IN ('
        '  SELECT MAX(id) FROM workspaces_documentchunk '
        '  GROUP BY document_id, chunk_index'
        ');',
    )
    schema_editor.execute(
        'CREATE UNIQUE INDEX IF NOT EXISTS uniq_document_chunk_index '
        'ON workspaces_documentchunk (document_id, chunk_index);',
    )


def drop_unique_doc_chunk_index(apps, schema_editor):
    schema_editor.execute('DROP INDEX IF EXISTS uniq_document_chunk_index;')


class Migration(migrations.Migration):

    dependencies = [
        ('workspaces', '0019_documentchunk_trgm_gin_index'),
    ]

    operations = [
        migrations.SeparateDatabaseAndState(
            state_operations=[
                migrations.AddConstraint(
                    model_name='documentchunk',
                    constraint=models.UniqueConstraint(
                        fields=('document', 'chunk_index'),
                        name='uniq_document_chunk_index',
                    ),
                ),
            ],
            database_operations=[
                migrations.RunPython(
                    create_unique_doc_chunk_index,
                    drop_unique_doc_chunk_index,
                ),
            ],
        ),
    ]
