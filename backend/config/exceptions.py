"""Custom DRF exception handler ensuring consistent error keys ('detail' and 'error')."""
from rest_framework.views import exception_handler


def api_exception_handler(exc, context):
    """Mirror 'detail' <-> 'error' on DRF dict error responses while preserving field errors."""
    response = exception_handler(exc, context)
    if response is not None and isinstance(response.data, dict):
        if 'detail' in response.data and 'error' not in response.data:
            response.data['error'] = str(response.data['detail'])
        elif 'error' in response.data and 'detail' not in response.data:
            response.data['detail'] = str(response.data['error'])
    return response
