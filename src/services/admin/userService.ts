/**
 * User admin service — user-related queries for admin panel.
 */
import { supabase } from "@/integrations/supabase/client";

export const userService = {
  async getTotalUserCount(): Promise<number> {
    const { count } = await supabase
      .from("profiles")
      .select("id", { count: "exact", head: true });
    return count ?? 0;
  },

};
