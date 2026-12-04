// The person's favourite boards (★ in the board switcher): which they are, and starring or
// unstarring one. The star changes at once in the cache and is saved behind it; a failed save
// puts the server's list back.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BoardFavouritesResponse } from '@rr/shared';
import { api } from '../api.js';
import { boardFavouritesQuery, keys } from '../queries.js';

export function useBoardFavourites() {
  const queryClient = useQueryClient();
  const favourites = useQuery(boardFavouritesQuery);
  const favouriteIds = new Set(favourites.data?.boardIds ?? []);

  const toggle = useMutation({
    mutationFn: ({ boardId, starred }: { boardId: string; starred: boolean }) =>
      starred ? api.favouriteBoard(boardId) : api.unfavouriteBoard(boardId),
    onMutate: async ({ boardId, starred }) => {
      await queryClient.cancelQueries({ queryKey: keys.boardFavourites });
      queryClient.setQueryData<BoardFavouritesResponse>(keys.boardFavourites, (current) => {
        const others = (current?.boardIds ?? []).filter((id) => id !== boardId);
        return { boardIds: starred ? [...others, boardId] : others };
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.boardFavourites }),
  });

  const setStarred = (boardId: string, starred: boolean) => toggle.mutate({ boardId, starred });
  return { favouriteIds, setStarred };
}
