package za.kaapspoor.server.ownroute;

import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

public interface OwnRouteRepository extends JpaRepository<OwnRoute, UUID> {

    List<OwnRoute> findByUserIdAndRevisionGreaterThanOrderByRevisionAsc(UUID userId, long revision, Pageable page);
}
