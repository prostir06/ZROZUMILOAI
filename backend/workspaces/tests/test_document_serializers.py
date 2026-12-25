"""Unit-тести document serializers."""
import io
import zipfile
from unittest.mock import MagicMock, patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, override_settings

from workspaces.document_serializers import (
    MAX_DOCX_UNCOMPRESSED_SIZE,
    WorkspaceDocumentUploadSerializer,
)


def _make_docx_bytes(entries=None):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
        for name, data in (entries or {'word/document.xml': b'<document/>'}).items():
            zf.writestr(name, data)
    return buf.getvalue()


class WorkspaceDocumentUploadSerializerTests(SimpleTestCase):
    @override_settings(RAG_MAX_FILE_SIZE=1024)
    def test_rejects_large_file(self):
        uploaded = SimpleUploadedFile('big.txt', b'x' * 2048)
        serializer = WorkspaceDocumentUploadSerializer(data={'file': uploaded})
        self.assertFalse(serializer.is_valid())
        self.assertIn('file', serializer.errors)

    def test_rejects_unsupported_extension(self):
        uploaded = SimpleUploadedFile('virus.exe', b'data')
        serializer = WorkspaceDocumentUploadSerializer(data={'file': uploaded})
        self.assertFalse(serializer.is_valid())

    def test_accepts_txt_file(self):
        uploaded = SimpleUploadedFile('note.txt', b'hello', content_type='text/plain')
        serializer = WorkspaceDocumentUploadSerializer(data={'file': uploaded})
        self.assertTrue(serializer.is_valid(), serializer.errors)

    def test_accepts_valid_pdf_magic_bytes(self):
        uploaded = SimpleUploadedFile('doc.pdf', b'%PDF-1.4\n1 0 obj\n', content_type='application/pdf')
        serializer = WorkspaceDocumentUploadSerializer(data={'file': uploaded})
        self.assertTrue(serializer.is_valid(), serializer.errors)

    def test_rejects_invalid_pdf_magic_bytes(self):
        uploaded = SimpleUploadedFile('fake.pdf', b'not a pdf', content_type='application/pdf')
        serializer = WorkspaceDocumentUploadSerializer(data={'file': uploaded})
        self.assertFalse(serializer.is_valid())
        self.assertIn('file', serializer.errors)

    def test_accepts_valid_docx_archive(self):
        uploaded = SimpleUploadedFile('doc.docx', _make_docx_bytes())
        serializer = WorkspaceDocumentUploadSerializer(data={'file': uploaded})
        self.assertTrue(serializer.is_valid(), serializer.errors)

    def test_rejects_corrupt_or_non_docx_archive(self):
        bad_zip = SimpleUploadedFile('fake.docx', b'not a zip')
        self.assertFalse(WorkspaceDocumentUploadSerializer(data={'file': bad_zip}).is_valid())

        missing_doc_xml = SimpleUploadedFile('empty.docx', _make_docx_bytes({'other.txt': b'hi'}))
        self.assertFalse(WorkspaceDocumentUploadSerializer(data={'file': missing_doc_xml}).is_valid())

    @patch('workspaces.document_serializers.zipfile.ZipFile')
    def test_rejects_docx_zip_bomb_exceeding_uncompressed_limit(self, mock_zipfile):
        info = MagicMock()
        info.file_size = MAX_DOCX_UNCOMPRESSED_SIZE + 1
        zf = MagicMock()
        zf.namelist.return_value = ['word/document.xml']
        zf.infolist.return_value = [info]
        mock_zipfile.return_value.__enter__.return_value = zf

        uploaded = SimpleUploadedFile('bomb.docx', b'PK\x03\x04dummy')
        serializer = WorkspaceDocumentUploadSerializer(data={'file': uploaded})
        self.assertFalse(serializer.is_valid())
        self.assertIn('file', serializer.errors)

    def test_rejects_empty_zero_byte_file(self):
        uploaded = SimpleUploadedFile('empty.txt', b'')
        serializer = WorkspaceDocumentUploadSerializer(data={'file': uploaded})
        self.assertFalse(serializer.is_valid())
        self.assertIn('file', serializer.errors)
