import Toybox.Lang;
import Toybox.WatchUi;

//! The back button leaves the app, as everywhere on the watch. A swipe does not: a sleeve or a bar
//! brushing the screen mid-set would close it.
class TimerDelegate extends WatchUi.InputDelegate {
    function initialize() {
        InputDelegate.initialize();
    }

    function onSwipe(event as SwipeEvent) as Boolean {
        return true;
    }
}
