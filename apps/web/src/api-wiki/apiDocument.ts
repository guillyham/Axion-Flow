// Header downloads and the endpoint catalogue share one cached contract from the server.
import { queryOptions } from '@tanstack/react-query';
import { api } from '../api.js';
export const apiDocumentQuery = queryOptions({
  queryKey: ['api-wiki', 'openapi'],
  queryFn: api.openApi,
});
