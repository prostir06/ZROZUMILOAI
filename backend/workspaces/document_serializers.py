"""Serializers for workspace documents."""
import zipfile

from rest_framework import serializers

from .models import WorkspaceDocument

MAX_DOCX_UNCOMPRESSED_SIZE = 50 * 1024 * 1024  # 50 MB zip-bomb guard


class WorkspaceDocumentSerializer(serializers.ModelSerializer):
    class Meta:
        model = WorkspaceDocument
        fields = (
            'id',
            'original_filename',
            'file_size',
            'status',
            'error_message',
            'chunk_count',
            'created_at',
            'updated_at',
        )
        read_only_fields = fields


class WorkspaceDocumentUploadSerializer(serializers.Serializer):
    file = serializers.FileField()

    def validate_file(self, uploaded_file):
        from django.conf import settings

        max_size = settings.RAG_MAX_FILE_SIZE
        if uploaded_file.size <= 0:
            raise serializers.ValidationError('Файл порожній')
        if uploaded_file.size > max_size:
            raise serializers.ValidationError(
                f'Файл занадто великий (макс. {max_size // (1024 * 1024)} МБ)',
            )

        from workspaces.rag.text_extractor import ALLOWED_EXTENSIONS

        name = uploaded_file.name or ''
        suffix = name.rsplit('.', 1)[-1].lower() if '.' in name else ''
        if f'.{suffix}' not in ALLOWED_EXTENSIONS:
            allowed = ', '.join(sorted(ALLOWED_EXTENSIONS))
            raise serializers.ValidationError(
                f'Непідтримуваний тип файлу. Дозволено: {allowed}',
            )

        if suffix == 'pdf':
            uploaded_file.seek(0)
            header = uploaded_file.read(5)
            uploaded_file.seek(0)
            if header != b'%PDF-':
                raise serializers.ValidationError('Файл не є коректним PDF-документом')
        elif suffix == 'docx':
            try:
                uploaded_file.seek(0)
                with zipfile.ZipFile(uploaded_file) as zf:
                    if 'word/document.xml' not in zf.namelist():
                        raise serializers.ValidationError('Файл не є коректним DOCX-документом')
                    total_uncompressed = sum(info.file_size for info in zf.infolist())
                    if total_uncompressed > MAX_DOCX_UNCOMPRESSED_SIZE:
                        raise serializers.ValidationError(
                            'Розпакований вміст DOCX перевищує допустимий ліміт',
                        )
            except (zipfile.BadZipFile, OSError) as exc:
                raise serializers.ValidationError('Файл не є коректним DOCX-документом') from exc
            finally:
                uploaded_file.seek(0)

        return uploaded_file
