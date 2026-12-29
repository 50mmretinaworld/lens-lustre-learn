import { useState } from "react";
import { useParams } from "react-router-dom";

/**
 * The page of an editor (/journal/new, /journal/edit/:id, the same for courses). Another id is another page, so `key` changes and
 * the editor is built again; the id its own first save gave is the page that is open already, so `key` stays and nothing is lost.
 */
export function useEditorPage() {
  const { id } = useParams<{ id: string }>();
  const [made, onMade] = useState<string | null>(null);
  return { id, key: !id || id === made ? "new" : id, onMade };
}
