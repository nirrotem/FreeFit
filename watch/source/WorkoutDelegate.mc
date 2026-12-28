import Toybox.Lang;
import Toybox.WatchUi;

//! Buttons for what counts, because a sleeve or a bar brushing the screen mid-set presses it: the
//! upper one marks the set done, the lower one takes that back or leaves the app. The screen only
//! takes swipes up and down, to look at the other exercises.
class WorkoutDelegate extends WatchUi.InputDelegate {
    private var _session as Session;

    function initialize(session as Session) {
        InputDelegate.initialize();
        _session = session;
    }

    function onKey(event as KeyEvent) as Boolean {
        var key = event.getKey();
        if (key == WatchUi.KEY_ENTER || key == WatchUi.KEY_START) {
            _session.press();
            return true;
        }
        if (key == WatchUi.KEY_ESC) {
            return _session.back();
        }
        return false;
    }

    function onSwipe(event as SwipeEvent) as Boolean {
        var direction = event.getDirection();
        if (direction == WatchUi.SWIPE_UP) {
            _session.move(1);
        } else if (direction == WatchUi.SWIPE_DOWN) {
            _session.move(-1);
        }
        // A swipe to the right would otherwise close the app.
        return true;
    }
}
