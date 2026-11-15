import { Menu } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { UserProfileDropdown } from './UserProfileDropdown';
import { NotificationDropdown } from './NotificationDropdown';
import { SearchDropdown } from './SearchDropdown';

export function TopNavigation() {
  const handleToggleSidebar = () => {
    window.dispatchEvent(new CustomEvent('toggle-mobile-sidebar'));
  };

  return (
    <header className="h-16 border-b border-border/80 bg-surface/90 backdrop-blur-xl sticky top-0 z-40 flex items-center justify-between px-4 lg:px-8 shadow-sm">
      <div className="flex items-center gap-3 flex-1">
        <Button
          variant="ghost"
          size="icon"
          onClick={handleToggleSidebar}
          className="md:hidden shrink-0 rounded-xl text-text-secondary hover:text-text-primary hover:bg-hover"
          aria-label="Toggle navigation menu"
        >
          <Menu className="w-5 h-5" />
        </Button>
        <div className="hidden md:flex flex-1 max-w-md">
          <SearchDropdown />
        </div>
      </div>
      
      <div className="flex items-center gap-2 md:gap-4 shrink-0">
        <NotificationDropdown />
        <UserProfileDropdown />
      </div>
    </header>
  );
}
